// TSClang Code Generator
// Walks the AST and produces C source.

import { PRIMITIVE_MAP, toCType, fmtSpec, mangleType, mangleParams, inferLiteralCType } from './types.js';
import { lex as _lex }   from './lexer.js';
import { parse as _parse } from './parser.js';
import { TscError } from './error.js';
import type { DiagSpan } from './error.js';
import { lookupDiagnostic, substituteParams, type DiagnosticCode } from './diagnostics.js';
import { ScopeManager } from './codegen/scope-manager.js';
import { BorrowTracker } from './codegen/borrow-tracker.js';
import { OutputBuffer } from './codegen/output-buffer.js';
import { _arcSlotReleaseC } from './codegen/misc/arc-helpers.js';
import type { Capabilities } from './profile.js';
import type { ThrowsCtx } from './codegen/top-level/decorators.js';
import { RUNTIME_HEADER, RUNTIME_WASM_HEADER, TSC_DEFINES, WASM_TARGET, DEFAULT_ALLOCATOR, DEFAULT_ASYNC, DEFAULT_USIZE, DEFAULT_BITS, DEFAULT_NUMBER, DEFAULT_MAX_ALIGN } from '@tsclang/shared';
import type { Program, Method, TypeRef, TypeAnn, TypeArray, TypeTuple, MethodSig, PropSig, FuncDecl, FuncOverload, ClassDecl, SymbolInfo, Expression, Call, Await, CatchClause, NodePos, Param, Argument, ObjLit, New, Arrow, ArrayLit, TemplateLit, Stmt, Block, FuncExpr, Literal, Binary, Unary, Assign, VarDecl, Switch, MatchCase, MatchPattern, TryCatch, Match, While, DoWhile, For, ForOf, Member, Decorator, Enum, ExtensionFunc, Interface, TypeAlias, DeclareModule, DeclareConst, DeclareFunction } from '@tsclang/ast';

export const DESKTOP_CAPABILITIES = {
  allocator: DEFAULT_ALLOCATOR,
  async: DEFAULT_ASYNC,
  fpu: true,
  bits: DEFAULT_BITS,
  usize: DEFAULT_USIZE,
  defaultNumber: DEFAULT_NUMBER,
  max_align: DEFAULT_MAX_ALIGN,
  unaligned_access: true,
  os: true,
  posix: true,
  strtoll: true,
};

// Returns { c: string, warnings: TscError[], exports: Object }
// opts.maxErrors — max errors before stopping (default 10, Infinity for --all-errors)
// opts.libraryMode — emit without #include and main() (for bundled deps)
// opts.importedModules — { [resolvedPath]: exportMap } pre-compiled module exports
// opts.sourceToPath    — { [importSource]: resolvedPath } for namespace import lookup
export function codegen(ast: Program, filename: string = 'input', src: string | null = null, opts: CodeGenOptions = {}) {
  const ctx = new Context(filename, src, opts);
  if (opts.maxErrors !== undefined) ctx._maxErrors = opts.maxErrors;
  if (opts.debugLines) ctx._debugLines = true;
  if (opts.libraryMode) ctx._libraryMode = true;
  if (opts.declarationModule) ctx._declarationModule = true;
  if (opts.depInitFns) ctx._depInitFns = opts.depInitFns;
  if (opts.modulePrefix) ctx._modulePrefix = opts.modulePrefix;
  if (opts.target) ctx._optsTarget = opts.target;
  if (opts.defaultNumber) ctx._optsDefaultNumber = opts.defaultNumber;
  if (opts.allocator) ctx._optsAllocator = opts.allocator;
  if (opts.scheduler) ctx._optsAsync = opts.scheduler;
  if (opts.strict) {
    ctx._strictRules = new Set(opts.strict);
  }
  if (opts.ramSize) ctx._optsRamSize = opts.ramSize;
  if (opts.stackSize) ctx._optsStackSize = opts.stackSize;
  ctx._capabilities = opts.capabilities || DESKTOP_CAPABILITIES;

  // Build namespace set and import renames from import nodes
  const namespaceImports = new Map(); // localName → resolvedPath
  const importRenames = new Map();    // resolvedPath → Map(originalName → localAlias)
  if (opts.importedModules && opts.sourceToPath && ast?.body) {
    for (const node of ast.body) {
      if (node.kind === 'Import' && node.names?.length) {
        const resolvedPath = opts.sourceToPath[node.source];
        if (!resolvedPath) continue;
        if (node.namespace && node.names?.[0]) {
          const n = node.names[0];
          namespaceImports.set(typeof n === 'object' ? n.name : n, resolvedPath);
        } else {
          if (!importRenames.has(resolvedPath)) importRenames.set(resolvedPath, new Map());
          const renames = importRenames.get(resolvedPath);
          for (const n of node.names) {
            if (typeof n === 'object' && n.alias) {
              renames.set(n.name, n.alias);
            }
          }
        }
      }
    }
  }

  // Pre-populate scope from already-compiled imported modules
  if (opts.importedModules) {
    for (const [resolvedPath, moduleExports] of Object.entries(opts.importedModules)) {
      if (!moduleExports) continue;
        // Check if this module is imported as a namespace
        let nsName: string | null = null;
      for (const [name, path] of namespaceImports) {
        if (path === resolvedPath) { nsName = name; break; }
      }
      if (nsName) {
        // Namespace import: define X as a namespace object
        ctx.define(nsName, { ctype: '_namespace', _isNamespace: true, _namespaceExports: moduleExports });
      } else {
        // Named import: put exports in scope, applying renames if any
        const renames = importRenames.get(resolvedPath);
        for (const [name, entry] of Object.entries(moduleExports)) {
          const localName = renames?.get(name) ?? name;
          if (entry._isTypeAlias) {
            ctx._typeAliases.set(localName, entry.cType!);
          } else if (entry.isStruct || entry.isEnum || entry.isScalarAlias) {
            // Type entry (class/interface/enum/struct) → register in type table
            ctx.classes.set(localName, entry as unknown as ClassMeta);
          } else {
            ctx.define(localName, entry);
          }
        }
      }
    }
  }
  // Store sourceToPath and importedModules for ExportFrom handling
  ctx._importedModules = opts.importedModules ?? {};
  ctx._sourceToPath = opts.sourceToPath ?? {};

  ctx.visitProgram(ast);
  const _hasInit = ctx._libInitStmts.length > 0 || ctx._depInitFns.length > 0;
  const _initFn = _hasInit ? `${ctx._modulePrefix ?? ''}__init` : null;
  return { c: ctx.emit(), warnings: ctx._warnings, exports: Object.fromEntries(ctx._exports), _initFn };
}

// ============================================================
// Class metadata — typed shape for entries in the `classes` map
// ============================================================

export interface ClassMetaField {
  name: string;
  typeAnn?: TypeAnn | null;
  ctype?: string;
  _ctype?: string;
  label?: string;
  const?: boolean;
  optional?: boolean;
  isMethod?: boolean;
  modifiers?: string[];
  rest?: boolean;
  elemType?: string;
}

export interface MethodInfo {
  isStatic: boolean;
  nameMangled: string;
  isMut: boolean;
  isExplicitMut: boolean;
  isMoveMethod: boolean;
  isIfaceMethod: boolean;
  // #382 Ф4: async method — emitted as a C_m state machine; calling it
  // without await is E415 in methodCall.
  isAsync?: boolean;
  // #385: the method's resolved C return type (move calls in statement
  // position park their owned result in a temp and free it immediately).
  retType?: string;
  // #367: source params of the method (AST) — call sites use them to
  // move-mark owned value-class arguments (E002/E003/W008 + zeroing).
  params?: Param[];
  _isThrowsFunc?: boolean;
  _resultType?: string;
  _resultIsVoid?: boolean;
  _resultValueType?: string;
  _resultErrKey?: string;
  _resultErrTypes?: string[];
}

export interface ClassMeta {
  // Kind discriminants
  isStruct?: boolean;
  // Declared with `class`/`struct` at top level (not a compiler-synthesized
  // shape: _anon_*, Pick/Omit/Partial, deferred destructuring). #355 follow-up:
  // only user classes get the owned-param release — synthesized shapes may
  // alias borrowed fields and have no typedef in the C output.
  _userClass?: boolean;
  isTuple?: boolean;
  isEnum?: boolean;
  isScalarAlias?: boolean;
  isMutable?: boolean;
  isPartial?: boolean;
  isConst?: boolean;
  isStringEnum?: boolean;
  isStringLiteralUnion?: boolean;
  isNumericLiteralUnion?: boolean;
  isKeyOf?: boolean;
  // Prefix of the enum constants for a string literal union. Plain unions name
  // them <cname>_<value>; a discriminated-union tag enum (Shape_tag) names its
  // constants after the union itself (Shape_circle, not Shape_tag_circle).
  enumConstPrefix?: string;
  // Discriminated union (tagged struct): tagField carries the variant tag,
  // tagKind tells bool vs enum(tag), tagMembers lists the literal values.
  isDiscriminatedUnion?: boolean;
  tagField?: string;
  tagKind?: 'bool' | 'string';
  tagMembers?: string[];
  // tagValue → payload field names of that variant (drives the per-tag _free)
  tagVariantFields?: Record<string, string[]>;
  readonly?: boolean;
  needsToString?: boolean;

  // Core data
  fields?: ClassMetaField[];
  methods?: Method[];
  members?: string[] | { name: string; value?: unknown }[];
  superClass?: string | null;
  implements_?: TypeRef[];
  innerType?: string;

  // C name (module-prefixed)
  _cname?: string;

  // Enum values
  values?: string[];

  // Pool metadata
  _isPool?: boolean;
  _poolSize?: number;
  _poolPtrType?: string;
  _poolAllocFn?: string;
  _poolDropFn?: string;
  _poolMaskVar?: string;
  _poolVar?: string;
  _poolMaskType?: string;
  _poolAllocEmitted?: boolean;
  _poolDropEmitted?: boolean;

  // Heap metadata
  _isHeap?: boolean;
  _heapClassName?: string;

  // #399 stage 3: arena metadata. An arena class REUSES the heap
  // representation (_isHeap stays true: X* ctype, p->f access, move/E002),
  // branching only at the new-site (tsc_arena_alloc bump) and at death
  // (X_free without tsc_free; a POD class drops to zero instructions).
  _isArena?: boolean;
  _arenaName?: string;

  // Free/cleanup metadata
  _classFreeEmitted?: boolean;
  _stringFields?: string[];
  _classFreeFn?: string;

  // Clone metadata (#384 A2): derived X_clone for "implements Clone" classes.
  // _classCloneEmitted is set before the field scan so cyclic field graphs
  // terminate; _classCloneFn stays unset when the class has a hand-written
  // clone() (user method wins the dispatch, nothing is derived).
  _classCloneEmitted?: boolean;
  _classCloneFn?: string;

  // Method metadata
  _methodNames?: Map<string, MethodInfo>;

  // Iterable
  _iterableElemType?: string;
  _iterStructName?: string;

  // Throws
  _isThrowsClass?: boolean;
  // Synthesized ctor parameter list of a ctor-less throws class (#356):
  // every declared field without an initializer becomes a parameter, in
  // declaration order — the message slot first when the class carries one
  // (declared, or inherited through `extends Error`). Call sites use this
  // for the arity check and the argument list of X_new.
  _synthCtorParams?: { name: string; ctype: string }[];

  // Decorator
  _decoratorInits?: { fieldName: string; cVal: string | boolean | number }[];

  // Misc
  _isInline?: boolean;
  _isVtable?: boolean;
  _vtableKind?: string;
  _virtual?: boolean;
}

// ============================================================
// Typed shapes for Context state
// ============================================================

export interface PoolVar {
  name: string;
  className: string;
  // #359 p2: field-owned heap entry — name is a member path like "a->next".
  // The entry lives in the owner local's frame so reverse-order emission
  // frees children before the owner. ownerSym._moved (owner moved out or
  // escaped via return) suppresses the drop; entryMoved guards re-emission.
  ownerSym?: SymbolInfo;
  ownerName?: string;
  entryMoved?: boolean;
}

export interface CleanupLevel {
  list: string[];
  set: Set<string>;
  // Index into the scope stack this frame was opened for (#298 s3): lets a
  // cleanup anchor to the scope that OWNS the symbol instead of the
  // innermost frame (e.g. array `push` inside a loop must not free the array
  // every iteration when it is declared outside the loop).
  scopeIdx?: number;
}

export interface StaticTask {
  name: string;
  stateType?: string;
  pollFn: string;
}

// #403: a background cooperative task — one static slot per spawn(task())
// site, polled by the main driver alongside the async main state machine.
export interface BgTaskInfo {
  slot: string;
  stateType: string;
  pollFn: string;
}

export interface AsyncFuncInfo {
  stateType: string;
  pollFn: string;
  resultCType: string | null;
  innerResultCType?: string;
  /** Throws error key: a single class name, or the joined union key
   *  (`ErrA_ErrB`); needed to build the Result slot free for try/catch
   *  exits (#354 phase 2) */
  throwsKey?: string | null;
  /** Normalized throws classes ([ErrA, ErrB, …]) — the union-aware
   *  companion to throwsKey (#356 p3) */
  throwsNames?: string[];
  /** TS spelling of the declared return type ('Promise<i32>'), for
   *  diagnostics — resultCType prints the C name (#403) */
  resultTSName?: string | null;
  params: unknown[];
}

export interface GenFuncInfo {
  stateType: string;
  resultType: string;
  nextFn: string;
  valueType: string;
  params: unknown[];
  letFields: unknown[];
}

export interface DeferredAnon {
  fields: { name: string; _ctype: string }[];
  init: Expression | null;
}

export interface FromEntriesEntry {
  typeAnn: TypeArray;
  init: Expression | null | undefined;
}

export interface ExtInfo {
  cFuncName: string;
  thisCType: string;
  thisIdent: string;
  retCType: string;
}

export interface FuncStackInfo {
  name: string;
  ownBytes: number;
  callees: string[];
}

export interface ThrowsClassInfo {
  hasMessage: boolean;
  hasStack: boolean;
  needsNew: boolean;
}

export interface HmCapInfo {
  count: number;
  cap: number;
}

export interface ArcClassInfo {
  arc?: boolean;
  weak?: boolean;
  refFirst?: boolean;
}

export interface DeclareModuleEntry {
  kind: string;
  name: string;
  typeAnn?: TypeAnn | null;
}

export interface SelfCtx {
  promoted: Set<string>;
  // Promoted name → frame field C type. Inside the poll/next body the scope
  // has no symbol for these (they live in the state struct), so inferType
  // resolves them through this map instead of falling back to int32_t.
  promotedTypes: Map<string, string>;
  inlined: Map<string, string>;
  inlinedTypes?: Map<string, string>;
  resultCType?: string | null;
  hasThrows?: boolean;
  throwsKey?: string | null;
  /** Normalized throws classes of the async fn (empty when no throws) —
   *  union-aware coverage checks and payload repacks (#356 p3) */
  throwsNames?: string[];
  spawnInfos?: SpawnInfo[];
  spawnVarAlias?: Map<string, string>;
  stringFields: string[];
  classFreeFields: { name: string; freeFn: string }[];
  arrayFields?: { name: string; elemIdent: string }[];
  /** Fixed backing arrays of Promise.all tuple bindings (`t_data[N]`,
   *  #362 p.3 / #445): every element owns its value arm, so _cleanup walks
   *  the array and releases each element by its owning kind. */
  fixedArrayFields?: { base: string; len: number; elemCType: string }[];
  // Arc allocations created by promoted `new` VarDecls — discovered while the
  // poll body emits (not known when selfCtx is built). freeFn is set when the
  // inner class owns strings: X_free runs before tsc_arc_release (#374d).
  arcFields?: { name: string; freeFn: string | null }[];
  // @heap class instances from promoted `new` VarDecls — same late discovery.
  // cname is the sanitized C name (X_free / tsc_free at cleanup).
  heapFields?: { name: string; cname: string }[];
  hasCleanup?: boolean;
  paramStringFields?: string[];
}

export interface TryCatchInfo {
  catchLabel: string;
  errVar: string;
  catches: CatchClause[];
}

export interface FuncMathThrow {
  errVar: string;
  throwLabel: string;
}

export interface ErrorOpts {
  label?: string | null;
  spans?: DiagSpan[];
  help?: string[];
  notes?: string[];
  code?: string | null;
  title?: string | null;
  secondary?: unknown;
  [key: string]: unknown;
}

export interface CodeGenOptions {
  maxErrors?: number;
  debugLines?: boolean;
  libraryMode?: boolean;
  depInitFns?: string[];
  modulePrefix?: string | null;
  /** Declaration-only module (.d.tsc): every top-level binding is implicitly
   *  exported — TS ambient-module semantics for declaration files. */
  declarationModule?: boolean;
  target?: string;
  defaultNumber?: string;
  allocator?: string;
  scheduler?: string;
  strict?: string[] | null;
  ramSize?: number;
  stackSize?: number;
  capabilities?: Capabilities;
  importedModules?: Record<string, Record<string, SymbolInfo> | null>;
  sourceToPath?: Record<string, string>;
}

// ============================================================
class Context {

  // Core state
  filename!: string;
  src!: string | null;
  _currentNode!: NodePos | null;

  // Output
  _output!: OutputBuffer;

  // Counters
  lambdaCount!: number;
  restCount!: number;
  closureCount!: number;
  tempCount!: number;
  loopCount!: number;
  indent!: number;
  // Plain-function → env-convention adapter cache (funcName → adapter C name)
  _fnAdapters!: Map<string, string>;

  // Scope & borrow tracking
  _scopeMgr!: ScopeManager;
  _borrowTracker!: BorrowTracker;
  _languageBuiltins!: Set<string>;

  // Symbol tables
  classes!: Map<string, ClassMeta>;
  interfaces!: Map<string, (MethodSig | PropSig)[]>;
  lambdas!: string[];
  inFunction!: boolean;
  currentFuncName!: string | null;
  currentFuncReturnType!: string | null;

  // Cleanup
  _blockCleanupStack!: CleanupLevel[];
  // #355 follow-up: class-param release statements (`X_free(&p)`) collected
  // by emitFuncBody and consumed by visitBlock once the fn body frame exists,
  // so params ride the same cleanup routes as block locals.
  _pendingParamCleanups: string[] | null = null;
  _usesGotoCleanup!: boolean;
  _throwsOwnedVars!: string[];
  _gotoCleanupPreDecls!: Map<string, string> | null;
  // #471: hoisted `var` pre-declarations (name → scalar C type) collected by
  // scanVarHoist for the scope currently being emitted — the function body
  // being visited (visitFnBody swaps this per fn, restoring the module map
  // afterwards) or the module top level (set once in visitProgram). The
  // var-decl interception demotes source `var x = e` to assignments against
  // these names.
  _varHoistPreDecls!: Map<string, string> | null;
  // #471: one-shot marker — visitFnBody sets the fn body Block it is about
  // to visit; stmtFns.visitBlock's hoist hook consumes it on that exact
  // block (identity check) and runs the scan before any statement emits.
  _fnBodyScanTarget!: Block | null;
  // Scope-exit (#354): live try/catch Result slots. Pushed by
  // _emitTryCatchResult before the arms are emitted, popped after its single
  // Result_free. Every early exit out of an arm (break/continue/return/
  // throw-new) flushes these first — the free is tag-checked, so a happy-path
  // exit pays only the discriminant test.
  _resultSlotStack!: { res: string; freeFn: string; catchParams: string[] }[];
  // #372: live block-local Arc bindings from Result extraction poses. The
  // binding lives inside a synthetic `if (ok)` block, so its release cannot
  // ride the regular block-cleanup frames (they belong to the enclosing
  // block, where the name is out of scope). Extraction pushes the name here
  // after `T *v = _res_N.value;` and pops it after the block-end release;
  // every early exit inside the block (return/throw/break/continue) flushes
  // the stack first, innermost (last-declared) first.
  _arcLocalStack!: string[];
  // #372: `_loopDepth` snapshot taken at each switch entry. A bare `break`
  // belongs to the switch (not the loop) while _loopDepth stayed at the
  // entry value — such a break stays inside the extraction happy-block's
  // extent, so it must NOT flush _arcLocalStack.
  _switchLoopDepths!: number[];
  _loopDepth!: number;
  _loopCleanupStack!: string[][];
  _loopBodyCleanups!: string[] | null;
  // True between _pushLoopCleanups() and the body block visit: identifies
  // the loop's own body block (vs nested if/catch/match blocks inside it)
  _inLoopBodyVisit!: boolean;

  // Emitted structs tracking
  _emittedArrayStructs!: Set<string>;
  _emittedOptStructs!: Set<string>;
  _emittedResultTypes!: Set<string>;
  _emittedHelpers!: Set<string>;
  _emittedImplicitVtables!: Set<string>;
  _emittedTasksPolls!: Set<string>;
  _emittedGenerics!: Set<string>;
  _emittedPromiseTypes!: Set<string>;
  _emittedResultErrKeys!: Set<string>;
  _emittedResultFrees!: Set<string>;
  _emittedGenericClasses!: Set<string>;
  _emittedAtomicTypes!: Set<string>;
  _emittedSignalTypedefs!: Set<string>;
  _emittedTasksStructs!: Set<string>;
  _emittedHashMaps!: Set<string>;
  _emittedHashMapFns!: Set<string>;
  _emittedChannelTypes!: Set<string>;
  _emittedChannelTryFns!: Set<string>;
  _staticChannelCount!: number;
  _emittedStaticMaps!: Set<string>;
  _emittedStaticMapFns!: Set<string>;
  _emittedMapStructs!: Set<string>;
  _emittedMapEntries!: Set<string>;
  _emittedSliceStructs!: Set<string>;
  _emittedTuples!: Set<string>;
  _emittedBlobTypeDef!: boolean | string;
  _emittedBufferTypeDef!: boolean;
  _emittedDataViewTypeDef!: boolean;
  _emittedTscClamp!: boolean;
  _emittedTscSecureRandomDef!: boolean;
  _emittedSliceU8!: boolean;
  _emittedReaderVtable!: boolean;
  _emittedWriterVtable!: boolean;
  _mapHasSetCalls!: Set<string>;
  _heapStringFuncs!: Set<string>;

  // State tracking
  _anonStructSigs!: Map<string, string>;
  _anonStructCount!: number;
  _cmpxchgCount!: number;
  _tasksStateCount!: number;
  _fromEntriesCount!: number;
  _staticTasks!: StaticTask[];
  // #403: background cooperative tasks (spawn(task()) sites), in emission order
  _bgTasks!: BgTaskInfo[];
  _bgTaskCount!: number;
  _asyncFuncs!: Map<string, AsyncFuncInfo>;
  // #398 Ф2: names of ALL async functions in the program, collected before
  // any emission phase runs (Phase A.0 funcRef VarDecls and forward refs are
  // processed before the functions themselves are emitted, so a guard keyed
  // on _asyncFuncs alone would miss them).
  _asyncFuncNames!: Set<string>;
  // Stored promises (#362 p.2): `const p = a()` in an async function defers
  // the call until the first `await p` — var name → the deferred call.
  _deferredPromises!: Map<string, { callName: string; args: Argument[]; aliasOf?: string }>;
  // Repeat-await slot sharing (#398 Ш3): canonical stored-call name → the
  // state slot that runs it. A repeated `await p` reuses the slot (the call
  // settles once); populated identically by the scanner and the emitter.
  _storedSlotOf!: Map<string, number>;
  // Canons with ≥2 direct await sites (#398 Ш3): only these need the
  // _aw_started_N flag + guard — a single site initializes unconditionally.
  _storedRepeat!: Set<string>;
  // Eager promises (#398 Ф3): `const p = Promise.resolve(v)` / `Promise.reject(e)`
  // in an async function — a resolved struct VALUE, not a deferred call. The
  // registry is the only way to tell them apart: the `Promise_i32` ctype is
  // shared with new-Promise snapshots, params and aliases. Var name → types.
  _eagerPromises!: Map<string, { promiseType: string; inner: string; rejected?: boolean }>;
  // #398 Ф3/2: active while emitting a Promise executor body inline. Direct
  // `resolve(v)` / `reject(e)` calls are intercepted in callToC and become
  // ready-struct assignments into `target` (a field name or `self->name`).
  _executorTarget: { target: string; promiseType: string; inner: string; errCType: string; resolveParam: string | null; rejectParam: string | null } | null = null;
  _generatorFuncs!: Map<string, GenFuncInfo>;
  _capturedSignalMap!: Map<string, string>;
  _persistentCaptureRefs!: Map<string, string>;
  _deferredAnons!: Map<string, DeferredAnon>;
  _genericClasses!: Map<string, ClassDecl>;
  _genericFuncs!: Map<string, FuncDecl>;
  _pendingOverloads!: Map<string, FuncOverload[]>;
  _declaredModules!: Map<string, DeclareModuleEntry[]>;
  _extensions!: Map<string, ExtInfo>;
  _typeAliases!: Map<string, string>;
  _genericAliases!: Map<string, import('./codegen/types/generic-alias.js').GenericAliasInfo>;
  _genericAliasInstances!: Map<string, string>;
  _genericAliasInFlight!: Set<string>;
  _pendingOptTypedefs!: Map<string, string>;
  _narrowedVars!: Set<string>;
  _narrowedUnknownVars!: Map<string, string>;
  _emittedUnknownStruct!: boolean;
  _inDeclare!: boolean;

  // W014 (#320): names whose '.ok' is read somewhere in the current function
  // body (null = collection not active, e.g. outside emitFuncBody and the
  // top-level ambient set); _resultUnwrapWarned dedups to one warning per
  // name per function.
  _fnOkReads!: Set<string> | null;
  _resultUnwrapWarned!: Set<string> | null;

  // W015 (#347): 'name.prop' member reads in the current function body (null
  // = collection not active); drives the discriminated-union unwrap warning —
  // a payload read needs a tag read of the same variable somewhere. Dedup per
  // 'name.prop' in _duUnwrapWarned.
  _fnMemberReads!: Set<string> | null;
  _duUnwrapWarned!: Set<string> | null;

  // Warnings & errors
  _warnings!: TscError[];
  _errors!: TscError[];
  _maxErrors!: number;

  // Library mode
  _libraryMode!: boolean;
  _declarationModule!: boolean;
  _libInitStmts!: string[];
  _depInitFns!: string[];
  _exports!: Map<string, SymbolInfo>;

  // CLI/config opts
  _optsTarget!: string | null;
  _optsDefaultNumber!: string | null;
  _optsAllocator!: string | null;
  _optsAsync!: string | null;
  _optsRamSize!: number | null;
  _optsStackSize!: number | null;

  // Explicit main
  _hasExplicitMain!: boolean;
  _explicitMainRetType!: string | null;
  _explicitMainThrows!: boolean;
  _explicitMainResultType!: string | null;
  _explicitMainErrTypes!: string[] | null;

  // Lex/parse & type checking
  _lex!: typeof _lex;
  _parse!: typeof _parse;

  // Config-derived (set in codegen() and visitProgram)
  _debugLines!: boolean;
  _modulePrefix!: string | null;
  _strictRules!: Set<string> | null;
  _capabilities!: Capabilities;
  _importedModules!: Record<string, Record<string, SymbolInfo> | null>;
  _sourceToPath!: Record<string, string>;
  _targetName!: string;
  _allocatorName!: string;
  _asyncName!: string | null;
  _ramSize!: number | null;
  _stackSize!: number | null;
  _defaultNumber!: string;
  _useArgcArgv!: boolean;

  // Registries (set in visitProgram pre-scans)
  _fromEntriesConsumed!: Map<string, FromEntriesEntry | null>;
  _arcClasses!: Map<string, ArcClassInfo>;
  _funcStackInfo!: Map<string, FuncStackInfo>;
  _throwsClasses!: Map<string, ThrowsClassInfo>;
  // #369: classes constructed with at least one argument (`new X(msg)`) —
  // drives X_new synthesis for ctor-less `extends Error` classes used outside
  // throws context (the message argument would be silently dropped by {0}).
  _ctorCallClasses!: Set<string>;
  // #375: class struct typedefs deferred as reorderable blocks. Each class
  // registers its struct line (plus a ctor-less synthesized `_new`, which
  // must stay adjacent) here and leaves a `\u0000${cname}` placeholder in
  // the typedefs sink at the source-declaration position.
  // `_resolveClassDefBlocks()` substitutes the blocks back at emit() time,
  // assigning them to the placeholder slots in value-dependency topological
  // order so a by-value field type is complete before the embedding struct.
  _classDefBlocks!: Map<string, string[]>;
  // #375: value-field dependency edges (dependent C name → embedded dep C
  // names) — the E129 adjacency graph stashed by the program pre-scan.
  // Cycles are E129 errors, so this is a DAG when present; null keeps
  // source declaration order (pre-scan did not run).
  _valueEdges!: Map<string, string[]> | null;
  _decoratorFns!: Map<string, unknown>;
  _decoratorNames!: Set<string>;
  _hmCapViolations!: Map<string, HmCapInfo>;
  _funcRefVars!: Set<string>;
  // #352 (W017): top-level variable names (long-lived storage targets) for
  // the transient-string diagnostic on allocator 'static' profiles.
  _topLevelVarNames!: Set<string>;
  _platformSkipped!: Map<string, string[]>;
  _emittedTasksTypedefs!: boolean;
  _allStructNames!: Set<string>;
  _forwardDeclared!: Set<string>;
  /** #388 bug 2: classes whose _ensureClassFree is currently on the stack
   * (mid-emission — `_classFreeFn` not set yet). An array free macro ensured
   * for such an element must cascade into `${className}_free` anyway: the
   * name is deterministic and the function is guaranteed to exist because
   * the array field that triggers the ensure is itself a resource. */
  _classFreeStack: string[] = [];
  /** #359 item 1: name-level pre-registration of user classes (source AND
   * cname keys), collected before Phase A — nullable field types (X | null →
   * X*) must see classes declared later in the source (mutual recursion). */
  _userClassPre!: Map<string, { cname: string; isHeap: boolean; isPool?: boolean }>;
  // Lazy function emission (#295 v2a): top-level functions not yet processed,
  // keyed by name. A forward call pulls the declaration on demand so its C
  // definition lands before the caller's (which is addTop'ed after its body).
  _pendingFuncs!: Map<string, Stmt[]>;
  _processedTopLevel!: Set<Stmt>;
  _inFlightFuncs!: Set<string>;   // C names whose definition is being emitted (cycle detection)
  _funcBuildStack!: string[];     // same names as a stack: last = body being built right now
  _prototypedFuncs!: Set<string>; // C names already forward-declared in output
  _processedVarDecls!: Set<Stmt>; // Phase A.0-promoted VarDecls (wrapper + unwrapped)
  _deferredStaticInits!: Map<Stmt, string[]>; // split-init statements (temp sequence + assignment) → flushed at source position

  // Nested named functions (#295 v2b): shared-cell env active for the block
  // being code-generated, fn-body params eligible as cells, and the
  // inside-a-closure boundary guard. #298 s4: entries carry the env's C local
  // name and parent link so `_outer` chains resolve across block/env levels.
  _activeEnv!: import('./codegen/misc/nested-fns.js').ActiveEnv | null;
  // #298 s4: closure/nested-fn env param type for the C fn being built — the
  // root of the env chain reachable as `env` inside that fn.
  _envParamType!: string | null;
  _fnBodyParamsForCells!: Param[] | null;
  _buildingClosureBody!: boolean;
  // #295 v2c-2: `for`/`for-of` bindings captured by arrows in the body become
  // per-iteration cells (fresh env each iteration; copy-in at entry, copy-out
  // on the cleanup path for C-style `for` only). The loop visitor sets this
  // map right before visiting the body; the body block's pre-scan consumes it.
  _pendingLoopCells!: Map<string, { ctype: string; copyOut: boolean }> | null;

  // #298 s3: hoisted closures are memoized per arrow node — some call paths
  // evaluate one argument expression twice (array `push` builds the call line
  // from a second pass over the element). A second hoist would emit a fresh
  // env/fn pair and split declaration/use numbering, producing invalid C.
  _closureMemo!: WeakMap<object, NonNullable<unknown>>;

  // #298 s3: names of block-local literal-backed arrays that receive `push`
  // anywhere in the block subtree. Their declaration heap-copies the
  // elements — a push on the static C literal would realloc non-heap
  // storage (UB). Stack of sets, one per active block.
  _litHeapifyStack!: Set<string>[];

  // Function-visit state
  _curFuncName!: string | null;
  _throwsCtx!: ThrowsCtx | null;
  _currentFuncIsNever!: boolean;
  _currentFuncLines!: string[];
  _funcDepth!: number;
  _funcMathThrow!: FuncMathThrow | null;
  _mathCatchLabel!: string | null;
  _mathErrVar!: string | null;

  // Async machinery
  _asyncCount!: number;
  _preScanTypes!: Map<string, string> | null;
  _selfCtx!: SelfCtx | null;
  _inAsyncFunc!: boolean;
  _asyncMainPollFn!: string | null;
  _asyncMainStateType!: string | null;
  _asyncMainIsDesktop!: boolean;
  _asyncBreakStack!: string[] | null;
  _asyncContinueStack!: string[] | null;
  _forOfEmitCount!: number;
  _forOfCount!: number;
  _fetchOptsCount!: number;
  _inAsyncTryCatch!: boolean;
  // While a try/catch body with awaits is being emitted, every awaited
  // Result's !ok guard jumps here instead of running the try tail on a zero
  // value (#354 phase 2). `_catch_N` (catch present) or `_err_N` (finally
  // without catch — error path runs finally, then propagates).
  _asyncTryCatchDivert!: string | null;
  // Id (label suffix K) of the async try/catch currently being emitted.
  // Divert sites record it so each try patches exactly its own sites after
  // its bind slot becomes known (#355).
  _asyncTryCatchK!: number | null;
  // Divert lines emitted inside the current try(s): one `if (!ok) divert`
  // line each, rewritten into a struct move into the bind slot once the
  // try's LAST throws await is known (#355). Consumed at try end.
  // siblingReleases (#445): ok-value arms of the OTHER group items that
  // this divert abandons — spliced into the rewritten line before the move.
  _asyncDivertSites!: { k: number; lineIdx: number; idx: number; name: string | null; indent: string; stmt: Stmt; siblingReleases?: string[] }[];
  // Sync `throw` sites emitted inside async try bodies (#355). A throw must
  // divert to the try's catch like a failed throws-await, but its destination
  // slot (bind await or a synthesized local Result) is only known after the
  // try body is emitted — so the site emits a unique marker line and records
  // its payload here for the try emitter to rewrite. Consumed at try end.
  // value: the thrown expression (null for join sites — there is no throw
  // stmt, the payload already sits in the spawn env); errCls: the error
  // class a join site carries (si.throwsTypeName), null for throw sites.
  _asyncThrowSites!: { k: number; marker: string; errC: string; stmt: Stmt; value: Expression | null; errCls: string | null }[];
  // Sync throws-calls inside an async try (#374c): same marker trick as
  // throw sites, but the rewrite is conditional — the call's own Result is
  // checked, and only its error arm moves into the try's slot. resName is
  // the local `Result_* _res_N` slot the call landed in; errCls is the
  // callee's first error class; errNames is the full throws list (#356 p3
  // union slots repack the arm per class composition).
  _asyncCallDivertSites!: { k: number; marker: string; resName: string; resultType: string; errCls: string; fnName: string; stmt: Stmt; errNames?: string[] }[];
  _expectedType!: string | null;
  // Iteration / spawn
  _inIterNextBody!: boolean;
  _iterNextElemType!: string;
  _iterNextOptType!: string;
  _iterNextIsComplex!: boolean;
  _inReturnContext!: boolean;
  _spawnCount!: number;

  // Statement flags
  _inFinallyBlock!: boolean;
  _inTryBlock!: boolean;
  _inMathTry!: boolean;
  _tryCatchInfo!: TryCatchInfo | null;
  // #357: sync try/catch in a function without a throws contract — active
  // while emitting the try body. Each catch arm owns a label and a payload
  // slot declared before the body; a Throw statement materializes the value
  // into the matching slot and jumps to the arm (static dispatch — the class
  // is known at the throw site).
  _syncTryInfo!: {
    arms: { label: string; varName: string; ctype: string; typeAnn: TypeRef | null; param: string | null; msgOwned?: boolean }[];
    endLabel: string;
  } | null;
  _inUnsafe!: boolean;
  _selectCount!: number;
  _inWeakUpgrade!: boolean;
  _staticMapInlineCount!: number;
  _newArrayElemHint!: string | null | undefined;

  // Block/pool stacks
  _currentBlockPoolVars!: PoolVar[] | null;
  _currentBlockHeapVars!: PoolVar[] | null;
  _poolVarStack!: PoolVar[][];
  _heapVarStack!: PoolVar[][];

  // Calls / stdlib state
  _lastSuppressConst!: boolean | undefined;
  _lastHalRead!: string | null;
  _lambdaParamHint!: string[] | null | undefined;
  _inComputedFn!: boolean;
  _lastComputedSigType: string | undefined;
  _lastComputedElemType: string | undefined;
  _handlerCount!: number;
  _batchCount!: number;
  _reactiveClosureCount!: number;
  _blobTextN!: number;
  _urlOptN!: number;
  _dvTmpCount!: number;
  _lastOptIsNull!: boolean | undefined;
  _lastPopEmpty!: boolean | undefined;
  _lastArrayElemReturn!: boolean | undefined;
  _lastAtNonNeg!: boolean | undefined;
  _lastCbRetType!: string;
  _genResultCount!: number;
  _asyncGenRetType!: string | null;

  // Misc state
  _inHoistedLambda!: boolean;
  _pendingDecoratorInits!: { fieldName: string; cVal: string | boolean | number }[] | null;
  _blobStrN!: number;
  _bufDataCount!: number;
  _blobDataCount!: number;
  _bssUsage!: number;
  _noOptEmit!: boolean;
  _postStmtCleanups!: string[];
  _panicHelpers!: Set<string>;
  // Sum of distinct env struct size estimates (static env pool default sizing)
  _envPoolBytes!: number;

  // Std module import flags (set when import is processed)
  _stdIoImported!: boolean;
  _stdHalImported!: boolean;
  _stdUrlImported!: boolean;
  _stdReactiveImported!: boolean;
  _stdWsImported!: boolean;
  _stdNetImported!: boolean;
  _stdFsImported!: boolean;
  _stdTemporalImported!: boolean;
  _stdEmbeddedImported!: boolean;
  _avrSleepModeImported!: boolean;
  _stdKeysImported!: boolean;

  constructor(filename: string, src: string | null = null, opts: CodeGenOptions = {}) {
    this.filename = filename;
    this.src = src;           // full source text (for error snippets)
    this._currentNode = null; // updated at entry of exprToC / visitStmt
    // Output buffers: delegated to OutputBuffer. A profile may point codegen
    // at its own C-runtime header (runtimeHeader, e.g. runtime_spectrum.h for
    // a retro platform package); without it the wasm target gets
    // runtime_wasm.h and everything else runtime.h.
    const _initInclude = `#include "${opts.capabilities?.runtimeHeader
      ?? (opts.target === WASM_TARGET ? RUNTIME_WASM_HEADER : RUNTIME_HEADER)}"`;
    this._output = new OutputBuffer(_initInclude);
    this.lambdaCount = 0;
    this.restCount = 0;
    this.closureCount = 0;
    this.tempCount = 0;
    this.loopCount = 0;
    this.indent = 4;
    this._fnAdapters = new Map();
    this._envPoolBytes = 0;

    // Symbol table: delegated to ScopeManager
    this._scopeMgr = new ScopeManager();
    // Borrow tracking: delegated to BorrowTracker
    this._borrowTracker = new BorrowTracker(this._scopeMgr);
    this._languageBuiltins = LANGUAGE_BUILTINS;
    // Known classes: name → { fields, methods }
    this.classes = new Map();
    // Known interfaces
    this.interfaces = new Map();
    // Lambda hoisted functions (emitted before main)
    this.lambdas = [];
    // Are we inside a function body (not main)?
    this.inFunction = false;
    this.currentFuncName = null;
    this.currentFuncReturnType = null;

    // Cleanup: per-block stack. Level 0 = main scope, level 1+ = function/block scopes
    this._blockCleanupStack = [{ list: [], set: new Set(), scopeIdx: 0 }];

    // goto cleanup for throws functions with owned vars
    this._usesGotoCleanup = false;
    this._throwsOwnedVars = [];
    this._gotoCleanupPreDecls = null;
    this._varHoistPreDecls = null;
    this._fnBodyScanTarget = null;
    this._resultSlotStack = [];
    this._arcLocalStack = [];
    this._switchLoopDepths = [];
    // #375: deferred class definition blocks + value-dependency edges
    // (edges assigned later by the program E129 pre-scan)
    this._classDefBlocks = new Map();
    this._valueEdges = null;

    // Loop depth: loop-local owned vars use _loopCleanupStack
    this._loopDepth = 0;
    this._loopCleanupStack = [];
    this._loopBodyCleanups = null;
    this._inLoopBodyVisit = false;

    // Types predefined in runtime.h — prevent codegen from re-emitting them
    this._emittedArrayStructs = new Set(['Array_string', 'Array_u8']);
    this._emittedOptStructs   = new Set(['opt_u8', 'opt_string']);
    this._emittedResultTypes = new Set();
    // free_u8/i32/f64/string are hardcoded in runtime.h — seed their keys so
    // _ensureArrayFreeMacro never re-emits a duplicate #define (f64 was
    // missing: a `f64[]` literal field init would have double-defined it).
    this._emittedHelpers = new Set(['free_i32', 'free_string', 'free_u8', 'free_f64']);
    this._emittedImplicitVtables = new Set();
    this._emittedTasksPolls = new Set();
    this._emittedGenerics = new Set();
    this._emittedPromiseTypes = new Set();
    this._emittedResultErrKeys = new Set();
    this._emittedResultFrees = new Set();
    this._emittedGenericClasses = new Set();
    this._emittedAtomicTypes = new Set();
    this._emittedSignalTypedefs = new Set();
    this._emittedTasksStructs = new Set();
    this._emittedHashMaps = new Set();
    this._emittedHashMapFns = new Set();
    this._emittedChannelTypes = new Set();
    this._emittedChannelTryFns = new Set();
    this._staticChannelCount = 0;
    this._emittedStaticMaps = new Set();
    this._emittedStaticMapFns = new Set();
    this._emittedMapStructs = new Set(['string_i32']);
    this._emittedMapEntries = new Set();
    this._emittedSliceStructs = new Set();
    this._emittedTuples = new Set();
    this._emittedBlobTypeDef = false;
    this._emittedBufferTypeDef = false;
    this._emittedDataViewTypeDef = false;
    this._emittedTscClamp = false;
    this._emittedTscSecureRandomDef = false;
    this._emittedSliceU8 = false;
    this._emittedReaderVtable = false;
    this._emittedWriterVtable = false;
    this._mapHasSetCalls = new Set();
    this._heapStringFuncs = new Set();
    this._anonStructSigs = new Map();
    this._anonStructCount = 0;
    this._cmpxchgCount = 0;
    this._tasksStateCount = 0;
    this._fromEntriesCount = 0;
    this._staticTasks = [];
    this._bgTasks = [];
    this._bgTaskCount = 0;
    this._asyncFuncs = new Map();
    this._asyncFuncNames = new Set();
    this._deferredPromises = new Map();
    this._storedSlotOf = new Map();
    this._storedRepeat = new Set();
    this._eagerPromises = new Map();
    this._executorTarget = null;
    this._generatorFuncs = new Map();
    this._capturedSignalMap = new Map();
    this._persistentCaptureRefs = new Map();
    this._deferredAnons = new Map();
    this._genericClasses = new Map();
    this._genericFuncs = new Map();
    this._pendingOverloads = new Map();
    this._pendingFuncs = new Map();
    this._processedTopLevel = new Set();
    this._inFlightFuncs = new Set();
    this._funcBuildStack = [];
    this._activeEnv = null;
    // #298 s4: type of the current C fn's `env` parameter when the fn is a
    // closure (hoistClosure) or a named nested fn taking a block env — block
    // envs allocated inside such fns rename their local and chain via _outer.
    this._envParamType = null;
    this._fnBodyParamsForCells = null;
    this._buildingClosureBody = false;
    this._pendingLoopCells = null;
    this._closureMemo = new WeakMap();
    this._litHeapifyStack = [];
    this._prototypedFuncs = new Set();
    this._processedVarDecls = new Set();
    this._deferredStaticInits = new Map();
    this._declaredModules = new Map();
    this._extensions = new Map();
    this._typeAliases = new Map();
    this._genericAliases = new Map();
    this._genericAliasInstances = new Map();
    this._genericAliasInFlight = new Set();
    this._pendingOptTypedefs = new Map();
    this._narrowedVars = new Set();
    this._narrowedUnknownVars = new Map();
    this._emittedUnknownStruct = false;
    this._inDeclare = false;
    this._fnOkReads = null;
    this._resultUnwrapWarned = null;
    this._fnMemberReads = null;
    this._duUnwrapWarned = null;

    // Collected warnings (printed after compilation, don't abort)
    this._warnings = [];

    // Collected errors (DiagnosticBag — filled by visitProgram)
    this._errors = [];
    this._maxErrors = 10; // increased by --all-errors

    // Library mode: emit without includes/main (for bundled deps)
    this._libraryMode = false;
    this._declarationModule = false;
    // Runtime init statements for library mode (non-const top-level vars)
    this._libInitStmts = [];
    // Dep init function names to call (from imported modules)
    this._depInitFns = [];
    // Exported symbols: name → scope entry (populated by case 'Export')
    this._exports = new Map();

    // CLI/config opts — set by codegen() from buildOpts
    this._optsTarget = null;
    this._optsDefaultNumber = null;
    this._optsAllocator = null;
    this._optsAsync = null;
    this._optsRamSize = null;
    this._optsStackSize = null;

    // Explicit user-defined main() — rename to __main and call from generated int main()
    this._hasExplicitMain = false;
    this._explicitMainRetType = null;
    this._explicitMainThrows = false;
    this._explicitMainResultType = null;
    this._explicitMainErrTypes = null;

    // Lex/parse helpers for template string expansion
    this._lex = _lex;
    this._parse = _parse;
  }

  // ----------------------------------------------------------------
  // Type checking (delegated to resolve/infer free functions)
  // ----------------------------------------------------------------
  resolveType(typeNode: TypeAnn | string | null | undefined): string { return resolveFns.resolveType(this, typeNode); }
  resolveTupleType(typeNode: TypeTuple, namedAs: string | null = null): string { return resolveFns.resolveTupleType(this, typeNode, namedAs); }
  typeDecl(typeNode: TypeAnn | null | undefined, name: string | null): string { return resolveFns.typeDecl(this, typeNode, name); }
  inferType(node: Expression | null | undefined): string { return inferFns.inferType(this, node); }
  _effectiveType(node: Expression | null | undefined): string { return inferFns._effectiveType(this, node); }
  _inferCall(node: Call): string { return inferFns._inferCall(this, node); }
  _inferMemberCall(node: Call): string | null { return inferFns._inferMemberCall(this, node); }
  inferTypeWithParams(arrowNode: Arrow, paramCType: string): string { return inferFns.inferTypeWithParams(this, arrowNode, paramCType); }

  // ----------------------------------------------------------------
  // Scope helpers (delegated to ScopeManager)
  // ----------------------------------------------------------------

  // Backward-compatible accessor — subdirectory code reads this.scopes directly.
  get scopes() { return this._scopeMgr.scopes; }

  // Backward-compatible accessors — subdirectory code accesses output buffers directly.
  get includes()   { return this._output.includes; }
  get typedefs()   { return this._output.typedefs; }
  get fwdDecls()   { return this._output.fwdDecls; }
  get topLevel()   { return this._output.topLevel; }
  get mainStmts()  { return this._output.mainStmts; }
  get lambdaLines() { return this._output.lambdaLines; }
  addFwd(line: string) { this._output.addFwd(line); }
  // Allow subdirectory code to manipulate addTop routing state
  get _lastAddedToTypedefs() { return this._output._lastAddedToTypedefs; }
  set _lastAddedToTypedefs(v) { this._output._lastAddedToTypedefs = v; }

  pushScope() {
    this._scopeMgr.pushScope();
    this._borrowTracker.pushScope();
  }
  popScope()  {
    const scope = this._scopeMgr.popScope();
    this._borrowTracker.onScopeExit(scope);
  }
  _trackRefBorrow(sym: SymbolInfo | null) { this._borrowTracker.trackRefBorrow(sym); }
  _trackMutBorrow(sym: SymbolInfo | null) { this._borrowTracker.trackMutBorrow(sym); }
  _trackMutQuarantine(sym: SymbolInfo | null, closureVarName: string | null = null) { this._borrowTracker.trackMutQuarantine(sym, closureVarName); }
  _releaseQuarantineBy(closureVarName: string) { this._borrowTracker.releaseQuarantineBy(closureVarName); }
  _derefStrPtr(sym: SymbolInfo | null | undefined, cexpr: string) {
    return sym?.ctype === 'String *' ? `(*${cexpr})` : cexpr;
  }
  _checkBorrowsAcrossAwait(awaitNode: Await) {
    for (const scopeLevel of this.scopes) {
      for (const [sname, sym] of scopeLevel) {
        if (sym._mutQuarantined) {
          throw this.errorCode('E019', awaitNode, { name: `"${sname}" (mutable reference)` });
        }
        if ((sym._refBorrowCount || 0) > 0) {
          throw this.errorCode('E019', awaitNode, { name: sname });
        }
      }
    }
  }
  _trackBorrowForRefReturn(callNode: Call, resultName: string, mode: string) {
    if (!callNode?.args?.length) return;
    const callee = callNode.callee;
    if (!callee || callee.kind !== 'Ident') return;
    const fnSym = this.lookup(callee.name);
    const params = fnSym?.params;
    if (!params) return;
    for (let i = 0; i < params.length && i < callNode.args.length; i++) {
      const param = params[i];
      const isRefMut = param.typeAnn?.kind === 'TypeRef' &&
        (param.typeAnn.name === 'Ref' || param.typeAnn.name === 'Mut');
      if (!isRefMut) continue;
      const innerName = param.typeAnn.typeArgs?.[0]?.name;
      if (innerName && this.interfaces.has(innerName)) continue;
      const argExpr = callNode.args[i].expr;
      if (argExpr?.kind !== 'Ident') continue;
      const argSym = this.lookup(argExpr.name);
      if (!argSym) continue;
      if (mode === 'Mut') {
        this._trackMutQuarantine(argSym);
      } else {
        if ((argSym._refBorrowCount || 0) === 0) {
          this._trackRefBorrow(argSym);
        }
      }
    }
  }
  define(name: string, info: SymbolInfo) {
    // Auto-mark heap pointer vars (ctype is "ClassName *" where ClassName is @heap)
    if (info?.ctype?.endsWith(' *') && !info._isHeap && !info._isPointer) {
      const clsName = info.ctype.slice(0, -2);
      const clsDef = this.classes.get(clsName);
      if (clsDef?._isHeap) {
        info._isHeap = true;
        // Auto-register in current block for auto-free at scope exit
        if (this._currentBlockHeapVars) {
          this._currentBlockHeapVars.push({ name, className: clsName });
        }
      }
    }
    this._scopeMgr.define(name, info);
  }
  _cap<K extends keyof Capabilities>(key: K): NonNullable<Capabilities[K]> {
    return ((this._capabilities as Capabilities)[key] ?? (DESKTOP_CAPABILITIES as Record<string, unknown>)[key]) as NonNullable<Capabilities[K]>;
  }
  /** #401: the arena bump rounds blocks to 2*sizeof(void *) — the alignment
   * every tsc_arena_alloc result is guaranteed to have (the static BSS
   * shoulder buffer is emitted with the same attribute). */
  _arenaAlign(): number { return 2 * this._ptrBytes(); }
  _errMsgField(errTypes: string[]) {
    const errType = errTypes?.[0];
    return this._msgFieldFor(errType);
  }
  _msgFieldFor(errType: string) {
    return (errType === 'TscError' || errType === 'MathError') ? 'message' : '_base.message';
  }
  _panicMsgExpr(resExpr: string, errTypes: string[]) {
    if (!errTypes || errTypes.length <= 1) {
      return `${resExpr}.error.${this._msgFieldFor(errTypes?.[0])}`;
    }
    const key = errTypes.join('_');
    const unionName = `_ErrUnion_${key}`;
    const helperName = `_tsc_panic_msg_${key}`;
    if (!this._panicHelpers) this._panicHelpers = new Set();
    if (!this._panicHelpers.has(key)) {
      this._panicHelpers.add(key);
      const cases = errTypes.map((et: string, i: number) =>
        `    case _Err_${et}: return e._${i}.${this._msgFieldFor(et)};`
      );
      this.addTop(`static String ${helperName}(${unionName} e) {\n    switch (e.tag) {\n${cases.join('\n')}\n    }\n    return STR_LIT("unknown error");\n}`);
    }
    return `${helperName}(${resExpr}.error)`;
  }
  _ptrBytes() {
    const m = { u16: 2, u32: 4, u64: 8 };
    return (m as Record<string, number>)[this._cap('usize')] ?? 4;
  }
  _isWasmBare() { return this._targetName === WASM_TARGET; }
  lookup(name: string) {
    return this._scopeMgr.lookup(name);
  }

  // W014 (#320): collect names whose '.ok' is read anywhere inside a
  // function body / statement list. Kind-agnostic deep walk over all object
  // fields (same pattern as the visitProgram pre-scans) — no node kind can
  // be missed. Suppression-only direction: a hit can only silence the
  // warning, never cause one, so including nested function interiors is
  // safe (no false positives).
  _collectOkReads(root: unknown): Set<string> {
    const out = new Set<string>();
    const walk = (n: unknown): void => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { for (const x of n) walk(x); return; }
      const nd = n as Record<string, unknown>;
      if (nd.kind === 'Member' && nd.prop === 'ok' &&
          (nd.object as Record<string, unknown> | undefined)?.kind === 'Ident') {
        const nm = (nd.object as { name?: unknown }).name;
        if (typeof nm === 'string') out.add(nm);
      }
      for (const key of Object.keys(nd)) {
        if (key === 'parent') continue;
        const child = nd[key];
        if (child && typeof child === 'object') walk(child);
      }
    };
    walk(root);
    return out;
  }

  // W014 (#320): '.value'/'.error' of a Result box is read while no '.ok'
  // read was collected for that variable in the enclosing function.
  _warnResultUnwrap(node: Expression, name: string, prop: string) {
    if (!this._fnOkReads || this._fnOkReads.has(name)) return;
    if (!this._resultUnwrapWarned) this._resultUnwrapWarned = new Set();
    if (this._resultUnwrapWarned.has(name)) return;
    this._resultUnwrapWarned.add(name);
    this.warnCode('W014', node, { name, prop });
  }

  // W015 (#347): collect every 'name.prop' member read for Ident objects —
  // the tag field of a discriminated union may be named anything ('ok',
  // 'kind'), so unlike W014 the whole member set is kept and probed as
  // 'name.<tagField>'. Suppression-only, same safety argument as _collectOkReads.
  _collectMemberReads(root: unknown): Set<string> {
    const out = new Set<string>();
    const walk = (n: unknown): void => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { for (const x of n) walk(x); return; }
      const nd = n as Record<string, unknown>;
      if (nd.kind === 'Member' &&
          (nd.object as Record<string, unknown> | undefined)?.kind === 'Ident') {
        const nm = (nd.object as { name?: unknown }).name;
        if (typeof nm === 'string' && typeof nd.prop === 'string') out.add(`${nm}.${nd.prop}`);
      }
      for (const key of Object.keys(nd)) {
        if (key === 'parent') continue;
        const child = nd[key];
        if (child && typeof child === 'object') walk(child);
      }
    };
    walk(root);
    return out;
  }

  // W015 (#347): a payload field of a discriminated-union variable is read
  // while no read of its tag field was collected in the enclosing function.
  _warnDiscriminatedUnwrap(node: Expression, name: string, prop: string, tagField: string) {
    if (!this._fnMemberReads || this._fnMemberReads.has(`${name}.${tagField}`)) return;
    if (!this._duUnwrapWarned) this._duUnwrapWarned = new Set();
    const key = `${name}.${prop}`;
    if (this._duUnwrapWarned.has(key)) return;
    this._duUnwrapWarned.add(key);
    this.warnCode('W016', node, { name, prop, tag: tagField });
  }

  // E120: an INFERRED literal (no annotation/expected type) with
  // heterogeneous elements is ambiguous — a tuple or explicit T[] is
  // required. Shared by the declaration interceptor (vardecl) and the
  // expression path (dispatch) so every literal path enforces it.
  _checkLitMixed(node: Expression | VarDecl, elems: { expr: Expression }[]) {
    if (elems.length <= 1) return;
    const elemTypes = elems.map((e) => {
      const t = this.inferType(e.expr);
      return t === 'String *' ? 'String' : t;
    });
    if (elemTypes.some((t) => t !== elemTypes[0])) {
      const tsName = (ct: string) => (ct === 'double' || ct === 'float') ? 'number' : this.ctypeToTsName(ct);
      const unique = [...new Set(elemTypes.map(tsName))];
      throw this.errorCode('E120', node, { detail: `mixed array literal — specify type: [${unique.join(', ')}] (tuple) or T[]` });
    }
  }

  _checkNoBareThrows(expr: Expression | null | undefined) {
    if (!expr) return;
    switch (expr.kind) {
      case 'Call': {
        if (expr.callee?.kind === 'Ident') {
          const sym = this.lookup(expr.callee.name);
          if (sym?._isThrowsFunc) {
            throw this.errorCode('E415', expr, { detail: `TypeError: Call to throws function '${expr.callee.name}()' requires error handling: use '?', '!', or assign to a variable first` });
          }
        }
        // Check method calls: obj.method() where method is throws
        if (expr.callee?.kind === 'Member') {
          const objType = this.inferType(expr.callee.object);
          const cls = this.classes.get(objType);
          if (cls?._methodNames) {
            const methodInfo = cls._methodNames.get(expr.callee.prop);
            if (methodInfo?._isThrowsFunc) {
              const errNames = (methodInfo._resultErrTypes ?? []).join(' | ');
              throw this.errorCode('E415', expr, { detail: `TypeError: Call to throws method '${expr.callee.prop}()' requires error handling: use '?', '!', or assign to a variable first (throws ${errNames})` });
            }
          }
        }
        for (const arg of expr.args ?? []) {
          this._checkNoBareThrows(arg.expr ?? arg);
        }
        break;
      }
      case 'Binary':
        this._checkNoBareThrows(expr.left);
        this._checkNoBareThrows(expr.right);
        break;
      case 'Member':
      case 'OptChain':
        this._checkNoBareThrows(expr.object);
        break;
      case 'Index':
        this._checkNoBareThrows(expr.object);
        this._checkNoBareThrows(expr.index);
        break;
      case 'RangeIndex':
        this._checkNoBareThrows(expr.object);
        this._checkNoBareThrows(expr.start);
        this._checkNoBareThrows(expr.end);
        break;
      case 'ArrayLit':
        for (const el of expr.elems ?? []) this._checkNoBareThrows(el.expr);
        break;
      case 'ObjLit':
        for (const p of expr.props ?? []) {
          if (p.value) this._checkNoBareThrows(p.value);
          if (p.expr) this._checkNoBareThrows(p.expr);
        }
        break;
      case 'Unary':
        this._checkNoBareThrows(expr.expr);
        break;
      case 'Ternary':
        this._checkNoBareThrows(expr.cond);
        this._checkNoBareThrows(expr.yes);
        this._checkNoBareThrows(expr.no);
        break;
      case 'Assign':
        this._checkNoBareThrows(expr.right);
        break;
      case 'Cast':
        this._checkNoBareThrows(expr.expr);
        break;
      case 'Typeof':
        this._checkNoBareThrows(expr.expr);
        break;
      case 'Drop':
        this._checkNoBareThrows(expr.expr);
        break;
      case 'Yield':
        if (expr.value) this._checkNoBareThrows(expr.value);
        break;
      case 'Await':
        this._checkNoBareThrows(expr.expr);
        break;
      case 'TemplateLit':
        for (const part of (expr.parts as { expr?: Expression }[])) {
          if (part.expr) this._checkNoBareThrows(part.expr);
        }
        break;
      case 'New':
        for (const a of expr.args ?? []) this._checkNoBareThrows(a.expr ?? a);
        break;
      case 'Match':
        this._checkNoBareThrows(expr.discriminant);
        break;
      case 'NonNull':
      case 'Propagate':
        break;
      default: break;
    }
  }

  // Throw a positioned TscError using a diagnostic code from the registry.
  // Resolves message template + help from DIAGNOSTICS, then merges opts.help on top.
  //   ctx.errorCode('E002', node, { name: 'x' }, { spans: [...] });
  errorCode(
    code: DiagnosticCode,
    node?: unknown,
    params?: Record<string, string | number>,
    opts: ErrorOpts = {},
  ): never {
    const entry = lookupDiagnostic(code);
    if (!entry) throw new Error(`Unknown diagnostic code: ${code}`);
    const n = (node ?? this._currentNode) as NodePos | null | undefined;
    const msg  = substituteParams(entry.message, params);
    // Help entries are templates too (diagnostics.ts substitutes them on the
    // lookupDiagnostic path) — codegen's errorCode must not diverge (#359).
    const help = [...(entry.help ?? []).map((h) => substituteParams(h, params)), ...(opts.help ?? [])];
    throw new TscError(msg, {
      filename: this.filename,
      line:   n?.line   ?? null,
      col:    n?.col    ?? null,
      endCol: n?.endCol ?? null,
      src:    this.src,
      notes:  opts.notes ?? [],
      label:  opts.label ?? null,
      spans:  opts.spans ?? [],
      help,
      code: entry.code,
      title: entry.title,
    });
  }

  // Collect a warning diagnostic using a diagnostic code from the registry.
  //   ctx.warnCode('W001', node, { type: 'Foo' });
  warnCode(
    code: DiagnosticCode,
    node?: unknown,
    params?: Record<string, string | number>,
    opts: ErrorOpts = {},
  ): void {
    const entry = lookupDiagnostic(code);
    if (!entry) throw new Error(`Unknown diagnostic code: ${code}`);
    const n = (node ?? this._currentNode) as NodePos | null | undefined;
    const msg  = substituteParams(entry.message, params);
    const help = [...(entry.help ?? []).map((h) => substituteParams(h, params)), ...(opts.help ?? [])];
    this._warnings.push(new TscError(msg, {
      kind:   'warning',
      filename: this.filename,
      line:   n?.line   ?? null,
      col:    n?.col    ?? null,
      endCol: n?.endCol ?? null,
      src:    this.src,
      notes:  opts.notes ?? [],
      label:  opts.label ?? null,
      spans:  opts.spans ?? [],
      help,
      code: entry.code,
      title: entry.title,
    }));
  }

  // #352: on allocator:'static' profiles a dynamic String (ring-pool
  // allocation) stored in long-lived storage is corrupted on the next pool
  // wrap. Warn; the no-transient-string strict rule escalates to E421.
  _warnTransientStringStore(node: unknown, dest: string): void {
    if (this._allocatorName !== 'static') return;
    if (this._strictRules?.has('no-transient-string')) this.errorCode('E421', node, { dest });
    else this.warnCode('W017', node, { dest });
  }

  // #406 (W018): on allocator:'static' a heap-backed literal in a loop body
  // allocates a fresh store from the pool on every iteration — churn grows
  // with the trip count (no leak: the per-iteration store is freed, TS
  // semantics are correct — this is a hoist-it-if-possible hint).
  _warnHeapLiteralInLoop(node: unknown, what: string): void {
    if (this._allocatorName !== 'static') return;
    if (this._loopDepth === 0) return;
    this.warnCode('W018', node, { what });
  }

  // Build a panic tag string for embedding in generated C code.
  // Returns "[E401]: division by zero" — code + resolved message from registry.
  panicTag(code: DiagnosticCode, params?: Record<string, string | number>): string {
    const entry = lookupDiagnostic(code);
    if (!entry) throw new Error(`Unknown diagnostic code: ${code}`);
    return `[${entry.code}]: ${substituteParams(entry.message, params)}`;
  }

  // Register a cleanup statement (e.g., "tsc_array_free_i32(&arr)") for main or function scope
  _registerCleanup(stmt: string) {
    if (this._usesGotoCleanup && this._throwsOwnedVars.includes(stmt)) return;
    if (this._usesGotoCleanup && this._gotoCleanupPreDecls) {
      for (const vname of this._gotoCleanupPreDecls.keys()) {
        if (stmt.includes(`&${vname})`) || stmt.includes(`(${vname})`) || stmt.includes(`(${vname}_env)`) || stmt.includes(`(${vname}.env)`)) {
          if (!this._throwsOwnedVars.includes(stmt)) {
            this._throwsOwnedVars.push(stmt);
          }
          return;
        }
      }
    }
    if (this._loopDepth > 0 && this._loopBodyCleanups) {
      if (!this._loopBodyCleanups.includes(stmt)) {
        this._loopBodyCleanups.push(stmt);
      }
      return;
    }
    if (this._usesGotoCleanup && this._blockCleanupStack.length === 2) {
      if (!this._throwsOwnedVars.includes(stmt)) {
        this._throwsOwnedVars.push(stmt);
      }
      return;
    }
    const top = this._blockCleanupStack[this._blockCleanupStack.length - 1];
    if (!top.set.has(stmt)) {
      top.set.add(stmt);
      top.list.push(stmt);
    }
  }

  // #298 s3: register a cleanup owned by a SYMBOL (e.g. the heap free for an
  // array grown via `push`) in the cleanup frame of the scope where the
  // symbol is declared — not the innermost frame. Without this, pushing to an
  // array declared outside a loop would free (reset) it at the end of every
  // iteration. Falls back to _registerCleanup when the declaration frame
  // cannot be identified (goto-cleanup mode, isolated body builds).
  _registerSymCleanup(symName: string, stmt: string) {
    if (this._usesGotoCleanup) return this._registerCleanup(stmt);
    let symIdx = -1;
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      if (this.scopes[i].has(symName)) { symIdx = i; break; }
    }
    if (symIdx >= 0) {
      for (let f = this._blockCleanupStack.length - 1; f >= 0; f--) {
        const lvl = this._blockCleanupStack[f];
        if (lvl.scopeIdx === symIdx) {
          if (!lvl.set.has(stmt)) {
            lvl.set.add(stmt);
            lvl.list.push(stmt);
          }
          return;
        }
      }
    }
    this._registerCleanup(stmt);
  }

  // #360: moving an Array_ handle (`let b = a;` / `b = a;`) hands the payload
  // to the destination — the source's `tsc_array_free_X(&src)` registration
  // must follow the value or the scope exit would free a zeroed handle (leak)
  // while the new owner never frees. Removes the source's registration from
  // whichever frame holds it (block / loop-body / throws-owned) and registers
  // the destination's in its declaration frame. Returns true when the source
  // owned a cleanup (i.e. a transfer happened).
  _arrayCleanupTransfer(srcName: string, dstName: string, elemIdent: string, registerDst = true): boolean {
    const srcStmt = `tsc_array_free_${elemIdent}(&${srcName})`;
    const dstStmt = `tsc_array_free_${elemIdent}(&${dstName})`;
    const tryRemove = (lst: string[] | null | undefined): boolean => {
      if (!lst) return false;
      const i = lst.indexOf(srcStmt);
      if (i < 0) return false;
      lst.splice(i, 1);
      return true;
    };
    let found = false;
    for (let f = this._blockCleanupStack.length - 1; f >= 0 && !found; f--) {
      const lvl = this._blockCleanupStack[f];
      if (tryRemove(lvl.list)) {
        lvl.set?.delete(srcStmt);
        found = true;
      }
    }
    if (!found) found = tryRemove(this._loopBodyCleanups);
    if (!found) found = tryRemove(this._throwsOwnedVars);
    if (!found) return false;
    // The destination inherits ownership — register its cleanup unless it
    // already owns one (e.g. it was itself a heap array being overwritten).
    // registerDst=false (#386): the destination is a class FIELD — its
    // payload is owned by the owner's _free cascade, not by a standalone
    // scope cleanup; only the source's registration is dropped.
    if (registerDst) {
      const has = (lst: string[] | null | undefined) => !!lst && lst.includes(dstStmt);
      const dstHas = this._blockCleanupStack.some((l) => has(l.list))
        || has(this._loopBodyCleanups) || has(this._throwsOwnedVars);
      if (!dstHas) this._registerSymCleanup(dstName, dstStmt);
    }
    return true;
  }

  _pushPostStmtCleanup(line: string) {
    if (!this._postStmtCleanups) this._postStmtCleanups = [];
    this._postStmtCleanups.push(line);
  }

  _flushPostStmtCleanups(lines: string[]) {
    if (this._postStmtCleanups?.length) {
      for (const cleanup of this._postStmtCleanups) lines.push(cleanup);
      this._postStmtCleanups = [];
    }
  }

  _ensureForwardDecl(cname: string) {
    if (this._forwardDeclared.has(cname)) return;
    this._forwardDeclared.add(cname);
    this.addTop(`typedef struct ${cname} ${cname};`);
  }

  // #388 bug 1: an Array_X typedef referencing X can land in the typedefs
  // sink BEFORE X itself is defined — either X was used as an array element
  // by an earlier class (Box { kids: Node[] } before Node), or X is being
  // defined right now with a self-referential array field (Node { kids:
  // Node[] }): _ensureArrayStruct fires from the field loop below the class
  // emission point. Emit `typedef struct X X;` in front of that line (or at
  // the current position when the line is still to come); the definition
  // then switches to the named-struct form via the _forwardDeclared check.
  _ensureForwardDeclForArrayElem(cname: string, selfRefArray: boolean) {
    if (this._forwardDeclared.has(cname)) return;
    const idx = this.typedefs.findIndex((l) => l.startsWith(`typedef struct { ${cname} *`));
    if (idx >= 0) {
      this.typedefs.splice(idx, 0, `typedef struct ${cname} ${cname};`);
      this._forwardDeclared.add(cname);
      return;
    }
    if (selfRefArray) this._ensureForwardDecl(cname);
  }

  // #359 item 1: resolve a user-class FIELD's C type. A nullable field of a
  // user (non-@heap) class compiles to X* — heap indirection: recursive
  // layouts stay finite (E129 no longer fires through it), the field owns
  // its malloc block and the owner's X_free cascades the drop. Locals and
  // params keep the opt_ value wrapper (embedded-friendly primitives);
  // @heap classes, pool refs, tuples and collections opt out below. The
  // result is memoized on the field node — one canonical type per field.
  /** #359 item 1: `X | null` where X is a bare TypeRef of a user (non-@heap)
   * class — the nullable-field shape that compiles to X*. Returns the C
   * pointer type, or null for anything else (Weak<T>/Ref<T>/Arc<T> wrappers,
   * arrays, tuples, primitives, aliases — they keep their own resolution). */
  _nullableUserClassFieldPtr(f: { typeAnn?: TypeAnn | null }): string | null {
    const ta = f.typeAnn;
    if (ta?.kind !== 'TypeUnion') return null;
    const allLeaves = this.flattenUnion(ta);
    const nonNull = allLeaves.filter((t: TypeAnn) => !(t.kind === 'TypeRef' && (t.name === 'null' || t.name === 'undefined'))
                                      && !(t.kind === 'TypeLiteral' && t.value === 'null'));
    if (nonNull.length !== 1 || allLeaves.length === nonNull.length) return null;
    const leaf = nonNull[0];
    if (leaf.kind !== 'TypeRef' || leaf.typeArgs?.length) return null;
    const nm = (leaf as TypeRef).name;
    const entry = this.classes.get(nm);
    const pre = this._userClassPre?.get(nm);
    const isUser = !!entry?._userClass || !!pre;
    const isHeap = !!(entry?._isHeap ?? pre?.isHeap);
    if (!isUser || isHeap || entry?.isTuple || entry?.isDiscriminatedUnion) return null;
    const cname = entry?._cname ?? pre?.cname ?? nm;
    this._ensureForwardDecl(cname);
    return `${cname} *`;
  }

  _fieldTypeCType(f: { _fctype?: string; typeAnn?: TypeAnn | null }): string {
    if (f._fctype) return f._fctype;
    // Peek before resolving: a nullable field of a user (non-@heap) class
    // compiles straight to X*. resolveType is NOT called on this path — its
    // opt_X side effect would embed X by value while X is still incomplete
    // (mid-Phase-A) and produce invalid C. opt_X materializes only when a
    // local/param position resolves the same union (Phase B, structs done).
    let out = this._nullableUserClassFieldPtr(f);
    if (out === null) out = this.resolveType(f.typeAnn!);
    f._fctype = out;
    return out;
  }

  // #359 item 1: classify a Member LHS/RHS as a nullable user-class field
  // (compiles to X*, inner class is NOT @heap — those follow the p2 alias
  // model). Returns the field's owner class entry and the resolved X* type,
  // or null when the member is not such a field.
  _nullableClassFieldInfo(objType: string | null | undefined, prop: string):
      { owner: ClassMeta; ftype: string; base: string } | null {
    if (!objType) return null;
    const base = objType.endsWith(' *') ? objType.slice(0, -2) : objType;
    const owner = this.classes.get(base);
    if (!owner?._userClass) return null;
    const field = (owner.fields ?? []).find((f) => f.name === prop);
    if (!field?.typeAnn) return null;
    // Strict shape: `X | null` of a bare user class — pointer-resolving
    // wrappers (Weak<T>, Ref<T>, …) must NOT enter the nullable-field path.
    const ptr = this._nullableUserClassFieldPtr(field);
    if (!ptr) return null;
    return { owner, ftype: this._fieldTypeCType(field), base: ptr.slice(0, -2) };
  }

  _genNextCall(sym: SymbolInfo, objC: string) {
    const gi = sym._gi as unknown as GenFuncInfo;
    const nextArgs: string[] = [...((sym._genArgs as string[]) ?? [])];
    const callArgs = nextArgs.length ? `&${objC}, ${nextArgs.join(', ')}` : `&${objC}`;
    return { gi, callExpr: `${gi.nextFn}(${callArgs})` };
  }

  _markPoolVarMoved(node: Expression | null) {
    if (node?.kind === 'Ident') {
      const sym = this.lookup(node.name);
      // #399 stage 1: pool refs are P* — detect via the class registry
      if (sym?.ctype?.endsWith(' *') && this.classes.get(sym.ctype.slice(0, -2))?._isPool) {
        sym._moved = true;
        sym._movedLine = node.line;
        sym._movedSourceNode = node;
      }
    }
  }

  // ------------------------------------------------------------------
  // #359 p2: field-owned heap entries ("a->next = new Node()").
  // A fresh @heap value assigned to a pointer field of an owner local
  // transfers the drop to the owner's frame — X_free does not cascade
  // plain pointer fields (alias model), so without this the value
  // leaks when only the owner is freed.
  // ------------------------------------------------------------------

  /** Frame index holding the owner local's own entry, or null. `innermost`
   * requires the entry in the current block's frame (straight-line same-scope
   * assigns only); otherwise any frame is accepted (return-escape). */
  _heapLocalFrameIdx(name: string, innermost = false): number | null {
    if (!this._heapVarStack?.length) return null;
    for (let s = this._heapVarStack.length - 1; s >= 0; s--) {
      if (this._heapVarStack[s].some((v) => v.name === name && !v.ownerSym)) {
        if (!innermost || s === this._heapVarStack.length - 1) return s;
        return null;
      }
    }
    return null;
  }

  // ------------------------------------------------------------------
  // #399 stage 2: @alloc(strategy, size?, name?) — universal allocation
  // decorator. The parser packs named args into ONE synthetic ObjLit arg.
  // ------------------------------------------------------------------

  /** Named-arg pairs of a decorator with the named form; [] when the
   * decorator used positional args (or none). */
  _allocNamedArgs(dec: { name: string; args?: Expression[] | null }): { key: string; value?: Expression }[] {
    const arg = dec.args?.[0] as Expression | undefined;
    if (dec.args?.length !== 1 || arg?.kind !== 'ObjLit') return [];
    return ((arg as { props?: { key?: unknown; value?: Expression }[] }).props ?? [])
      .map((p) => ({ key: String(p.key), value: p.value }));
  }

  /** Allocation strategy string of @alloc's named args, null when absent. */
  _allocStrategy(dec: { name: string; args?: Expression[] | null }): string | null {
    const strat = this._allocNamedArgs(dec).find((p) => p.key === 'strategy')?.value;
    if (strat?.kind === 'Literal' && (strat as { litType?: string }).litType === 'string') {
      return String((strat as { value?: unknown }).value);
    }
    return null;
  }

  /** True when the class's allocation strategy resolves to @heap — either
   * the @heap sugar or @alloc(strategy: "heap"). Single source of truth for
   * pre-registration (program scan) and generic-template paths. */
  _isHeapAlloc(decorators?: { name: string; args?: Expression[] | null }[]): boolean {
    if (!decorators) return false;
    if (decorators.some((d) => d.name === 'heap')) return true;
    const alloc = decorators.find((d) => d.name === 'alloc');
    return !!alloc && this._allocStrategy(alloc) === 'heap';
  }

  /** #399 stage 3: True when the class allocates as a POINTER — @heap or
   * @arena (sugar or @alloc spelling alike). Arena classes share the heap
   * representation, so the pre-registration scan and the generic-template
   * path must treat them identically. */
  _isPtrAlloc(decorators?: { name: string; args?: Expression[] | null }[]): boolean {
    if (!decorators) return false;
    if (decorators.some((d) => d.name === 'heap' || d.name === 'arena')) return true;
    const alloc = decorators.find((d) => d.name === 'alloc');
    if (!alloc) return false;
    const s = this._allocStrategy(alloc);
    return s === 'heap' || s === 'arena';
  }

  /** "a->next->next" → "a->next != NULL && a->next->next != NULL" */
  _heapFieldGuard(path: string): string {
    const parts = path.split('->');
    const guards: string[] = [];
    for (let n = 2; n <= parts.length; n++) {
      guards.push(parts.slice(0, n).join('->') + ' != NULL');
    }
    return guards.join(' && ');
  }

  /** Exact-path field entry (any frame), for drop-on-overwrite. */
  _findHeapFieldEntry(path: string): PoolVar | null {
    if (!this._heapVarStack) return null;
    for (const frame of this._heapVarStack) {
      for (const v of frame) {
        if (v.ownerSym && v.name === path) return v;
      }
    }
    return null;
  }

  /** Remove the exact-path entry and everything deeper under it. */
  _removeHeapFieldEntries(path: string) {
    if (!this._heapVarStack) return;
    for (const frame of this._heapVarStack) {
      for (let i = frame.length - 1; i >= 0; i--) {
        const n = frame[i].name;
        if (frame[i].ownerSym && (n === path || n.startsWith(path + '->'))) {
          frame.splice(i, 1);
        }
      }
    }
  }

  /** Owner local reassigned or left scope-tracking — its field entries are
   * stale (they would drop fields of the NEW value). */
  _unregisterOwnerFieldEntries(rootName: string) {
    if (!this._heapVarStack) return;
    for (const frame of this._heapVarStack) {
      for (let i = frame.length - 1; i >= 0; i--) {
        if (frame[i].ownerName === rootName) frame.splice(i, 1);
      }
    }
  }

  /** Static member-path analysis: `a.next.next` → { path: "a->next->next" }
   * when the root is an @heap local and every hop lands on a @heap pointer
   * field. Computed/computed-index and non-Ident roots are rejected. */
  _heapMemberPath(node: Expression | null | undefined): { path: string; rootName: string; rootSym: SymbolInfo; className: string } | null {
    let n: any = node;
    while (n?.kind === 'NonNull') n = n.expr;
    if (n?.kind !== 'Member' || n.computed) return null;
    const parts: string[] = [];
    let cur: any = n;
    while (cur?.kind === 'Member' && !cur.computed) {
      if (typeof cur.prop !== 'string') return null;
      parts.unshift(cur.prop);
      cur = cur.object;
      while (cur?.kind === 'NonNull') cur = cur.expr;
    }
    if (cur?.kind !== 'Ident' || parts.length === 0) return null;
    const rootSym = this.lookup(cur.name);
    if (!rootSym?._isHeap || !rootSym.ctype?.endsWith(' *')) return null;
    let clsName = rootSym.ctype.slice(0, -2);
    for (const prop of parts) {
      const cls = this.classes.get(clsName);
      if (!cls?._isHeap) return null;
      const f = (cls.fields ?? []).find((ff: any) => ff.name === prop);
      if (!f) return null;
      const ft = (f as any)._ctype || (f.typeAnn ? this.resolveType(f.typeAnn) : null);
      if (!ft?.endsWith(' *')) return null;
      clsName = ft.slice(0, -2);
    }
    if (!this.classes.get(clsName)?._isHeap) return null;
    return { path: `${cur.name}->${parts.join('->')}`, rootName: cur.name, rootSym, className: clsName };
  }

  /** Assign hook for `owner.field… = rhs` on @heap chains. Emits drop-old,
   * registers/invalidates field entries, applies local-move parity. */
  _handleHeapFieldAssign(node: Assign, lines: string[], depth: number) {
    if (node.op !== '=' || node.left?.kind !== 'Member') return;
    const info = this._heapMemberPath(node.left);
    if (!info) return;
    // Register only same-frame straight-line assigns: the owner entry must
    // live in the CURRENT block frame. Conditional/nested-block assigns are
    // conservatively skipped (a leak, never a wrong free).
    const frameIdx = this._heapLocalFrameIdx(info.rootName, true);
    if (frameIdx == null) {
      // Still invalidate: a conditional assign to the same path must not be
      // dropped later by a stale outer registration.
      this._removeHeapFieldEntries(info.path);
      return;
    }
    const I = ' '.repeat(this.indent * depth);
    const rhs = node.right;
    let register = false;
    let movedSym: SymbolInfo | null = null;
    if (rhs?.kind === 'New' && !rhs.arraySize && this.classes.get(rhs.name)?._isHeap) {
      register = true;
    } else if (rhs?.kind === 'Ident') {
      if (rhs.name === info.rootName) {
        // Self-referential (a.next = a): keep the owner's own drop only.
        this._removeHeapFieldEntries(info.path);
        return;
      }
      const rs = this.lookup(rhs.name);
      if (rs?._isHeap && rs.ctype?.endsWith(' *')) {
        // Move into the field — same parity as local-to-local moves.
        if (rs._moved) {
          throw this.errorCode('E002', rhs, { name: rhs.name });
        }
        if (rs.varKind === 'const') {
          if (this._strictRules?.size) {
            this.warnCode('W008', node, { name: rhs.name });
          } else {
            throw this.errorCode('E003');
          }
        }
        movedSym = rs;
        register = true;
      }
    }
    // Drop-on-overwrite: the old field value owned here dies before replace.
    const existing = this._findHeapFieldEntry(info.path);
    if (existing && !existing.entryMoved) {
      const _drop = this._heapDeathDrop(existing.className, info.path);
      if (_drop) lines.push(`${I}if (${this._heapFieldGuard(info.path)}) { ${_drop}; }`);
    }
    this._removeHeapFieldEntries(info.path);
    if (register) {
      this._heapVarStack[frameIdx].push({
        name: info.path, className: info.className, ownerSym: info.rootSym, ownerName: info.rootName,
      });
    }
    if (movedSym) {
      movedSym._moved = true;
      movedSym._movedLine = node.line;
      movedSym._movedSourceNode = rhs!;
      if (movedSym.varKind === 'let') {
        this._pushPostStmtCleanup(`${I}${(rhs as any).name} = NULL;`);
      }
    }
  }

  _checkMoved(sym: SymbolInfo | null | undefined, node: NodePos | null, name: string) {
    if (sym?._closureEnvVar) return;
    if (sym?._moved) {
      const ms = sym._movedSourceNode as NodePos | undefined;
      throw this.errorCode('E002', node, { name }, {
        label: 'use of moved value',
        spans: ms?.line != null ? [{ line: ms.line, col: ms.col, endCol: ms.endCol, char: '-', label: 'value moved here' }] : [],
      });
    }
  }

  // #437: `throw` is a move point for the thrown value — the payload leaves
  // the frame (propagation, tsc_throw) or lands in the arm slot (sync divert
  // #436 / async marker). Mark the thrown ident moved so any later read is
  // E002, exactly like after an assign/arg move; re-throw aliases (catch
  // params) are covered too — their single reference travels up. Always
  // called AFTER the throw expression is emitted: marking earlier would trip
  // _checkMoved on the throw site itself.
  _markThrowMoved(val: unknown) {
    const v = val as { kind?: string; name?: unknown; line?: number } | null | undefined;
    if (!v || v.kind !== 'Ident' || typeof v.name !== 'string') return;
    const sym = this.lookup(v.name);
    if (!sym || sym._moved) return;
    sym._moved = true;
    sym._movedLine = v.line;
    sym._movedSourceNode = v as NodePos;
  }

  _checkFieldMoved(sym: SymbolInfo | null | undefined, prop: string, node: NodePos | null, objName: string) {
    if (sym?._movedFields && sym._movedFields.includes(prop)) {
      const ms = (sym._movedFieldSourceNode as Record<string, NodePos> | undefined)?.[prop];
      throw this.errorCode('E006', node, { field: `${objName}.${prop}` }, {
        label: 'use of moved value',
        spans: ms?.line != null ? [{ line: ms.line, col: ms.col, endCol: ms.endCol, char: '-', label: 'value moved here' }] : [],
      });
    }
  }

  // #384: a Member/Index expression rooted in an owner (object field, array
  // element) would be shallow-copied when used in a move position — a
  // by-value call argument, a let-init, or a return value — while the owner
  // still frees the payload on cleanup: premature + double release. Called
  // from those three positions before emission. Borrows (Ref/Mut params),
  // pointer indirections (nullable/@heap fields, `X *`), strings, and fresh
  // values (call roots, methods) never reach the throw.
  _checkMoveOutOfOwner(node: unknown) {
    type N = { kind?: string; prop?: string; object?: unknown; name?: string };
    const n = node as N | null | undefined;
    if (!n) return;
    if (n.kind === 'Index') {
      // Array elements: same shallow-copy hazard. Only owned user-class
      // elements with a real free function are rejected (the ones the
      // callee/owner releases) — a fields-only class (e.g. two i32) is
      // trivially copyable and stays allowed.
      const arrT = this.inferType(n.object as never);
      if (typeof arrT === 'string' && arrT.startsWith('Array_')) {
        const elem = arrT.slice(6);
        const ec = this.classes.get(elem);
        if ((ec?._userClass && ec._classFreeFn) || (elem.startsWith('Array_') && !elem.endsWith(' *'))) {
          // #384 A3: nested arrays (xs: Inner[][], xs[0] is Array_Inner) are
          // owned payloads too — the returning function's scope cleanup
          // frees the backing store the returned handle points into.
          throw this.errorCode('E009', n);
        }
      }
      return;
    }
    if (n.kind !== 'Member') return;
    const props: string[] = [];
    let cur = n as N | null | undefined;
    while (cur?.kind === 'Member') { props.unshift(cur.prop as string); cur = cur.object as N | null | undefined; }
    if (!cur || cur.kind !== 'Ident') return;   // fresh values (call roots) — fine
    const rootSym = this.lookup(cur.name as string);
    let ct = rootSym?.ctype;
    if (!ct) return;
    for (const prop of props) {
      if (ct.endsWith(' *')) return;            // heap/nullable indirection — a pointer copy borrows
      const cls = this.classes.get(ct);
      if (!cls?._userClass) return;             // shapes/tuples/arrays — outside #384 scope
      const f = (cls.fields ?? []).find((ff) => ff.name === prop);
      if (!f) return;                           // method — yields a fresh value
      ct = this._fieldTypeCType(f);
    }
    // Only classes with a real free function are hazardous: the shallow copy
    // would be released by the new owner while the original owner's cleanup
    // releases it again. A fields-only class (two i32) is trivially
    // copyable — getters returning such fields keep working.
    const fin = this.classes.get(ct);
    if (fin?._userClass && fin._classFreeFn) {
      throw this.errorCode('E007', n, { field: `${cur.name as string}.${props.join('.')}` });
    }
    // #384 A3: an owned array field is the same hazard — the owner's slot
    // keeps the handle while the receiver believes it owns the payload.
    // Array structs live in _emittedArrayStructs, not in classes, so the
    // walk above consumed the field but the class lookup misses it.
    if (ct.startsWith('Array_') && !ct.endsWith(' *')) {
      throw this.errorCode('E007', n, { field: `${cur.name as string}.${props.join('.')}` });
    }
  }

  // #451: a borrow (Ref<T>/Mut<T>/Arc<T> param or Arc local) flowing into an
  // owned-by-value slot — return value, class field store, array element
  // store — would emit the pointer itself where C wants a value (invalid C:
  // "incompatible types"/"invalid initializer"). Mirror the E016
  // call-argument contract; pointer-typed slots legitimately keep the handle.
  _checkBorrowIntoOwnedSlot(node: unknown, slotCType?: string | null): void {
    if (slotCType && slotCType.endsWith(' *')) return;
    const n = node as { kind?: string; name?: string } | null | undefined;
    if (!n || n.kind !== 'Ident' || !n.name) return;
    const sym = this.lookup(n.name);
    let bt: string | null = null;
    if (sym?.isRefParam) bt = 'Ref<T>';
    else if (sym?.isMutParam) bt = 'Mut<T>';
    else if (sym?.isArc) bt = 'Arc<T>';
    if (!bt) return;
    throw this.errorCode('E016', n, { borrow_type: bt, name: n.name });
  }

  _hasPendingCleanups() {
    if (this._usesGotoCleanup) {
      if (this._loopBodyCleanups?.length) return true;
      for (let b = this._blockCleanupStack.length - 1; b >= 2; b--) {
        if (this._blockCleanupStack[b].list.length) return true;
      }
      return false;
    }
    if (this._loopBodyCleanups?.length) return true;
    for (let b = this._blockCleanupStack.length - 1; b >= 1; b--) {
      if (this._blockCleanupStack[b].list.length) return true;
    }
    if (this._hasPendingHeapCleanups()) return true;
    return false;
  }

  _hasPendingHeapCleanups() {
    if (!this._heapVarStack) return false;
    for (let s = this._heapVarStack.length - 1; s >= 0; s--) {
      for (const v of this._heapVarStack[s]) {
        // #359 p2: field entries are suppressed by the OWNER's move state
        if (v.ownerSym) {
          if (!v.ownerSym._moved && !v.entryMoved) return true;
          continue;
        }
        const sym = this.scopes.length > 0 ? this.lookup(v.name) : null;
        if (!sym?._moved) return true;
      }
    }
    return false;
  }

  _emitHeapCleanup(lines: string[], I: string) {
    if (!this._heapVarStack) return;
    for (let s = this._heapVarStack.length - 1; s >= 0; s--) {
      const vars = this._heapVarStack[s];
      for (let i = vars.length - 1; i >= 0; i--) {
        const v = vars[i];
        const { name, className } = v;
        // #359 p2: field entry ("a->next") — guard every hop, suppress when
        // the owner moved out (return/move) — the field drop travels with it
        if (v.ownerSym) {
          if (v.ownerSym._moved || v.entryMoved) continue;
          const cls = this.classes.get(className);
          if (cls?._isHeap) {
            const _drop = this._heapDeathDrop(className, name);
            if (_drop) lines.push(`${I}if (${this._heapFieldGuard(name)}) { ${_drop}; }`);
            v.entryMoved = true;
          }
          continue;
        }
        const sym = this.scopes.length > 0 ? this.lookup(name) : null;
        if (sym?._moved) continue;
        const cls = this.classes.get(className);
        if (cls?._isHeap) {
          const _drop = this._heapDeathDrop(className, name);
          if (_drop) lines.push(`${I}if (${name} != NULL) { ${_drop}; }`);
          if (sym) sym._moved = true;
        }
      }
    }
  }

  // #457: strip an Arc slot's scope-exit release from every cleanup frame
  // (block / loop-body / throws-owned). Unlike _suppressCleanupFor's
  // substring matchers, only the slot's exact registration shapes match —
  // `tsc_arc_release(x)` and `X_free(x); tsc_arc_release(x)` — so nothing
  // belonging to another variable can be caught. Used when a reassign
  // changes the slot's ownership state (share/borrow resync).
  _arcCleanupRemove(varName: string) {
    const matches = (s: string) =>
      s === `tsc_arc_release(${varName})` ||
      (s.endsWith(`; tsc_arc_release(${varName})`) && s.includes(`(${varName}); `));
    for (let b = this._blockCleanupStack.length - 1; b >= 1; b--) {
      const level = this._blockCleanupStack[b];
      for (let i = level.list.length - 1; i >= 0; i--) {
        if (matches(level.list[i])) level.list.splice(i, 1);
      }
      level.set = new Set(level.list);
    }
    if (this._loopBodyCleanups) {
      this._loopBodyCleanups = this._loopBodyCleanups.filter((s) => !matches(s));
    }
    if (this._throwsOwnedVars) {
      this._throwsOwnedVars = this._throwsOwnedVars.filter((s) => !matches(s));
    }
  }

  _suppressCleanupFor(varName: string, includeMainScope = false) {
    const matchers = [
      `&${varName})`, `(${varName})`, `(${varName},`, `(${varName}_env)`, `(${varName}.env)`,
    ];
    const matches = (s: string) => matchers.some(m => s.includes(m));
    // #436: includeMainScope is set only for top-level throws — level 0 is
    // the main() scope there, and the var being moved out of it is exactly
    // the one to suppress. Inside a function, level 0 belongs to the top
    // level: a same-named local must never suppress main's cleanup.
    for (let b = this._blockCleanupStack.length - 1; b >= (includeMainScope ? 0 : 1); b--) {
      const level = this._blockCleanupStack[b];
      for (let i = level.list.length - 1; i >= 0; i--) {
        if (matches(level.list[i])) level.list.splice(i, 1);
      }
      level.set = new Set(level.list);
    }
    if (this._loopBodyCleanups) {
      this._loopBodyCleanups = this._loopBodyCleanups.filter((s) => !matches(s));
    }
    if (this._throwsOwnedVars) {
      this._throwsOwnedVars = this._throwsOwnedVars.filter((s) => !matches(s));
    }
  }

  _snapshotHeapMoved() {
    const snapshot = new Map();
    if (!this._heapVarStack) return snapshot;
    for (let s = 0; s < this._heapVarStack.length; s++) {
      for (const { name } of this._heapVarStack[s]) {
        const sym = this.scopes.length > 0 ? this.lookup(name) : null;
        if (sym) snapshot.set(sym, !!sym._moved);
      }
    }
    return snapshot;
  }

  _restoreHeapMoved(snapshot: Map<SymbolInfo, boolean>) {
    for (const [sym, moved] of snapshot) {
      sym._moved = moved;
    }
  }

  _hasCleanupFor(varName: string, includeMainScope = false) {
    const matchers = [
      `&${varName})`, `(${varName})`, `(${varName},`, `(${varName}_env)`, `(${varName}.env)`,
    ];
    const matches = (s: string) => matchers.some(m => s.includes(m));
    // #436: includeMainScope lets a top-level throw see the main() scope
    // (level 0) — function bodies keep excluding it (name-based matching
    // would confuse a local with a same-named top-level var).
    for (let b = this._blockCleanupStack.length - 1; b >= (includeMainScope ? 0 : 1); b--) {
      for (const stmt of this._blockCleanupStack[b].list) {
        if (matches(stmt)) return true;
      }
    }
    if (this._loopBodyCleanups) {
      for (const s of this._loopBodyCleanups) {
        if (matches(s)) return true;
      }
    }
    return false;
  }

  _pushLoopCleanups() {
    const arr: string[] = [];
    this._loopCleanupStack.push(arr);
    this._loopBodyCleanups = arr;
    // Mark: the very next block visited is this loop's own body — only it
    // feeds _loopBodyCleanups (break/continue need its releases at the end
    // of the iteration). Nested blocks inside the body suspend the loop
    // interception in visitBlock: their scope-end release always executes,
    // so their owned locals must stay block-scoped.
    this._inLoopBodyVisit = true;
  }

  _popLoopCleanups() {
    this._loopCleanupStack.pop();
    this._loopBodyCleanups = this._loopCleanupStack.length > 0
      ? this._loopCleanupStack[this._loopCleanupStack.length - 1]
      : null;
  }

  _emitAllLoopCleanups(lines: string[], indent: string) {
    for (let l = this._loopCleanupStack.length - 1; l >= 0; l--) {
      const arr = this._loopCleanupStack[l];
      for (let i = arr.length - 1; i >= 0; i--) {
        lines.push(`${indent}${arr[i]};`);
      }
    }
  }

  _emitLoopBodyCleanups(lines: string[], indent: string) {
    if (!this._loopBodyCleanups?.length) return;
    for (let i = this._loopBodyCleanups.length - 1; i >= 0; i--) {
      lines.push(`${indent}${this._loopBodyCleanups[i]};`);
    }
  }

  // Scope-exit (#354): release every live try/catch Result slot, innermost
  // first. Called by early exits out of a catch arm (break/continue/return)
  // and by throw-new (the displaced error must not leak). Tag-checked free:
  // on a happy-path exit this is a no-op beyond the discriminant test.
  // borrowExpr: an exit expression that references a slot's catch param
  // (`return e` / `return e.message`) borrows that slot's payload — its
  // slot is skipped so the borrow stays live (full transfer tracking is a
  // later #354 phase; today this is the conservative non-dangling choice).
  _emitLiveSlotFrees(lines: string[], I: string, borrowExpr?: unknown) {
    if (!this._resultSlotStack.length) return;
    const src = borrowExpr ? JSON.stringify(borrowExpr) : null;
    for (let i = this._resultSlotStack.length - 1; i >= 0; i--) {
      const sl = this._resultSlotStack[i];
      if (src && sl.catchParams.some((pn) => src.includes(`"name":"${pn}"`))) continue;
      lines.push(`${I}${sl.freeFn}(&${sl.res});`);
    }
  }

  // #372: release every live extraction-posed Arc binding, last-declared
  // first. Early exits inside the synthetic `if (ok)` block call this before
  // leaving; by then any value read out of the Arc must already be
  // materialized (return-value temp, throw's _thrown_N) — callers guarantee
  // that ordering.
  _emitArcLocalReleases(lines: string[], I: string) {
    if (!this._arcLocalStack.length) return;
    for (let i = this._arcLocalStack.length - 1; i >= 0; i--) {
      // #394: primary-slot death convention — X_free cascades the pointee's
      // owned resources before the release (_arcSlotReleaseC resolves the
      // inner class through the still-live symbol).
      lines.push(`${I}${_arcSlotReleaseC(this, this._arcLocalStack[i])};`);
    }
  }

  _emitPoolDrops(lines: string[], I: string) {
    if (!this._poolVarStack?.length) return;
    for (let p = this._poolVarStack.length - 1; p >= 0; p--) {
      const poolVars = this._poolVarStack[p];
      for (let i = poolVars.length - 1; i >= 0; i--) {
        const { name, className } = poolVars[i];
        const sym = this.scopes.length > 0 ? this.lookup(name) : null;
        if (sym?._moved) continue;
        const cls = this.classes.get(className);
        if (cls?._isPool) {
          this._ensurePoolDrop(className);
          lines.push(`${I}${cls._poolDropFn}(${name});`);
          if (sym) sym._moved = true;
        }
      }
    }
  }

  _emitHeapDrops(lines: string[], I: string) {
    if (!this._heapVarStack?.length) return;
    for (let p = this._heapVarStack.length - 1; p >= 0; p--) {
      const heapVars = this._heapVarStack[p];
      for (let i = heapVars.length - 1; i >= 0; i--) {
        const { name, className } = heapVars[i];
        const sym = this.scopes.length > 0 ? this.lookup(name) : null;
        if (sym?._moved) continue;
        const cls = this.classes.get(className);
        if (cls?._isHeap) {
          const _drop = this._heapDeathDrop(className, name);
          if (_drop) lines.push(`${I}if (${name} != NULL) { ${_drop}; }`);
          if (sym) sym._moved = true;
        }
      }
    }
  }

  _emitFuncCleanup(lines: string[], I: string) {
    if (this._usesGotoCleanup) {
      if (this._loopBodyCleanups?.length) {
        for (let i = this._loopBodyCleanups.length - 1; i >= 0; i--) {
          lines.push(`${I}${this._loopBodyCleanups[i]};`);
        }
      }
      for (let b = this._blockCleanupStack.length - 1; b >= 2; b--) {
        const level = this._blockCleanupStack[b];
        for (let i = level.list.length - 1; i >= 0; i--) {
          lines.push(`${I}${level.list[i]};`);
        }
      }
      return;
    }
    if (this._loopBodyCleanups?.length) {
      for (let i = this._loopBodyCleanups.length - 1; i >= 0; i--) {
        lines.push(`${I}${this._loopBodyCleanups[i]};`);
      }
    }
    for (let b = this._blockCleanupStack.length - 1; b >= 1; b--) {
      const level = this._blockCleanupStack[b];
      for (let i = level.list.length - 1; i >= 0; i--) {
        lines.push(`${I}${level.list[i]};`);
      }
      level.list = [];
      level.set = new Set();
    }
    this._emitHeapCleanup(lines, I);
  }

  _snapshotCleanups() {
    return this._blockCleanupStack.map((l: CleanupLevel) => ({ list: [...l.list], set: new Set(l.set) }));
  }

  _restoreCleanups(snapshot: { list: string[]; set: Set<string> }[]) {
    for (let i = 0; i < this._blockCleanupStack.length; i++) {
      this._blockCleanupStack[i].list = snapshot[i].list;
      this._blockCleanupStack[i].set = snapshot[i].set;
    }
  }

  // ----------------------------------------------------------------
  // Output helpers
  // ----------------------------------------------------------------
  ind(n = 1) { return ' '.repeat(this.indent * n); }

  // #375: resolve deferred class definition blocks into the typedefs sink.
  // Each `\u0000${cname}` placeholder slot receives one block; the slot
  // assignment order is the stable topological order over the value-field
  // dependency edges (embedded types first). When source order already
  // satisfies every edge the assignment is the identity — the C layout
  // stays byte-identical for unaffected programs. Lines between the
  // placeholders (fwd typedefs, Result unions, blanks) keep their positions.
  _resolveClassDefBlocks() {
    if (this._classDefBlocks.size === 0) return;
    const blocks = this._classDefBlocks;
    const names = [...blocks.keys()]; // source declaration order
    const order = [...names];
    const edges = this._valueEdges;
    if (edges) {
      // Stable Kahn: take the first not-yet-placed name (in source order)
      // whose in-block dependencies are all placed. E129 guarantees a DAG,
      // so a candidate always exists; the cap is a paranoia net only —
      // leftovers (unreachable for valid input) keep source order.
      const depsOf = (n: string): string[] => (edges.get(n) ?? []).filter((d) => blocks.has(d));
      const placed = new Set<string>();
      order.length = 0;
      const remaining = [...names];
      let cap = names.length * names.length + names.length;
      while (remaining.length > 0 && cap-- > 0) {
        const idx = remaining.findIndex((n) => depsOf(n).every((d) => placed.has(d)));
        if (idx < 0) break;
        const [n] = remaining.splice(idx, 1);
        placed.add(n);
        order.push(n);
      }
      order.push(...remaining);
    }
    // Substitute slot-by-slot: the j-th placeholder gets order[j]'s block.
    const sink = this.typedefs;
    const out: string[] = [];
    let slot = 0;
    for (const line of sink) {
      if (line.charCodeAt(0) === 0 && blocks.has(line.slice(1))) {
        out.push(...blocks.get(order[slot++])!);
      } else {
        out.push(line);
      }
    }
    for (let i = 0; i < out.length; i++) sink[i] = out[i];
    sink.length = out.length;
  }

  emit() {
    // #375: substitute deferred class blocks before anything scans the
    // typedefs sink (a `\u0000Name` placeholder would false-positive a
    // \bName\b match in the fwd-decl pre-top scan below).
    this._resolveClassDefBlocks();
    // Trim trailing blanks then push section with trailing blank separator
    const _pushSection = (arr: string[], parts: string[]) => {
      const trimmed = [...arr];
      while (trimmed.length && trimmed[trimmed.length - 1] === '') trimmed.pop();
      if (trimmed.length === 0) return;
      parts.push(...trimmed);
      parts.push('');
    };

    // #298 s1: keep a forward declaration only when code emitted BEFORE the
    // definition actually references the global; otherwise the topLevel
    // definition suffices and the C layout stays byte-identical for programs
    // without capturing closures. Two pre-definition zones are scanned:
    //   1. typedefs + lambda sections (closure bodies, reactive/static envs);
    //   2. topLevel lines preceding the definition (#298 s2: class-instance
    //      globals are emitted at their source position in Phase B, which is
    //      after class methods — a method body may reference the global).
    // Env/class struct blocks are stripped first: a struct FIELD named like the
    // global (e.g. `int32_t x;` inside a spawn env) is not a reference.
    const _scanPreTop: string[] = [];
    let _inStructBlock = false;
    const _stripStructBlock = (l: string): string => l.replace(/typedef struct \{[^}]*\}/, '');
    for (const l of [...this.typedefs, ...this.lambdaLines]) {
      if (_inStructBlock) {
        if (l.startsWith('}')) _inStructBlock = false;
        continue;
      }
      if (/^typedef struct/.test(l) && !l.includes('}')) { _inStructBlock = true; continue; }
      _scanPreTop.push(_stripStructBlock(l));
    }
    const _fwdNeeded = (line: string): boolean => {
      // #368: pointer declarators (`static Node *n;`) put a `*` right before
      // the name — allow an optional `*` there so the line parses instead of
      // falling through to "keep the fwd" unconditionally.
      const m = line.match(/^static\s+(?:const\s+)?(.+?)\s*\*?\s*([A-Za-z_][A-Za-z0-9_]*)(?:\[[^\]]*\])?;$/);
      if (!m) return true;
      const name = m[2];
      const re = new RegExp(`\\b${name}\\b`);
      if (_scanPreTop.some((l) => re.test(l))) return true;
      // TopLevel zone: reference lines before the definition line itself
      // Pointer declarators (`static Node *n = NULL;`) carry a `*` between
      // the type and the name — `[^;=]*?` lets the zone cover them without
      // crossing `=`/`;` into initializer literals (#368 heap split-init).
      const declRe = new RegExp(`^static\\s+(?:const\\s+)?[^;=]*?\\b${name}\\b\\s*(?:\\[[^\\]]*\\])?\\s*[=;]`);
      const defIdx = this.topLevel.findIndex((l) => declRe.test(l));
      if (defIdx < 0) return true; // definition not found — keep to be safe
      return this.topLevel.slice(0, defIdx).some((l) => re.test(l));
    };
    const fwdKept = this.fwdDecls.filter(_fwdNeeded);

    // Library mode: emit typedefs + fwd decls + lambdas + topLevel + __init (no includes, no main)
    if (this._libraryMode) {
      const parts: string[] = [];
      _pushSection(this.typedefs, parts);
      _pushSection(fwdKept, parts);
      _pushSection(this.lambdaLines, parts);
      _pushSection(this.topLevel, parts);
      _pushSection(this._output.lateLines, parts);
      // Emit __init function for runtime initializations
      if (this._libInitStmts.length > 0 || this._depInitFns.length > 0) {
        const _fnName = `${this._modulePrefix ?? ''}__init`;
        parts.push(`void ${_fnName}(void) {`);
        for (const fn of this._depInitFns) {
          parts.push(`    ${fn}();`);
        }
        for (const stmt of this._libInitStmts) {
          parts.push(`    ${stmt}`);
        }
        parts.push('}');
        parts.push('');
      }
      while (parts.length && parts[parts.length - 1] === '') parts.pop();
      return parts.length ? parts.join('\n') + '\n' : '';
    }

    // Full emit: includes → typedefs → fwd decls → lambdas → topLevel → main
    const parts: string[] = [];
    // Pre-generate main's panic message expression (may addTop helper functions)
    let _mainPanicMsg: string | null = null;
    if (this._hasExplicitMain && this._explicitMainThrows) {
      _mainPanicMsg = this._panicMsgExpr('_unwrap_main', this._explicitMainErrTypes ?? []);
    }
    if (this._asyncName === 'libuv') parts.push(`#define ${TSC_DEFINES.SCHEDULER_LIBUV}`);
    // Static env pool default, sized to this program's closures (2× slack over
    // the distinct-env estimate, floor 64). User -DTSC_ENV_POOL_SIZE wins via
    // the #ifndef guard. Only for static-allocator targets on the stock
    // runtime.h (custom runtimeHeader / wasm ship their own runtime).
    if (this._envPoolBytes > 0 && this._optsAllocator === 'static'
        && !this._capabilities?.runtimeHeader && this._optsTarget !== WASM_TARGET) {
      parts.push(`#ifndef TSC_ENV_POOL_SIZE`);
      parts.push(`#define TSC_ENV_POOL_SIZE ${Math.max(64, this._envPoolBytes * 2)}`);
      parts.push(`#endif`);
    }
    parts.push(...[...this.includes].sort());
    parts.push('');
    _pushSection(this.typedefs, parts);
    _pushSection(fwdKept, parts);
    _pushSection(this.lambdaLines, parts);
    _pushSection(this.topLevel, parts);
    // #403: libuv driver for background tasks — one idle callback polls the
    // async main machine and every task slot, stopping when all are done.
    // Lives in lateLines (before main) because _main_sm must be a static
    // global for the callback to see it.
    // #338: the same callback form drives a std/net-importing libuv program
    // without background tasks too — it needs the net wait hook between
    // polls, which the shared TSC_RUN_ASYNC macro cannot carry (its symbols
    // only exist when std/net.h is included).
    if ((this._bgTasks?.length || this._stdNetImported) && this._asyncMainPollFn && this._asyncName === 'libuv') {
      const bgT = this._bgTasks ?? [];
      const allDone = bgT.map((t: BgTaskInfo) => `(!${t.slot}_started || ${t.slot}._done)`).join(' && ');
      this._output.lateLines.push('');
      this._output.lateLines.push(`/* #403: cooperative background tasks (libuv driver) */`);
      this._output.lateLines.push(`static ${this._asyncMainStateType} _main_sm;`);
      this._output.lateLines.push(`static void _tsc_bg_uv_idle_cb(uv_idle_t *h) {`);
      this._output.lateLines.push(`    (void)h;`);
      this._output.lateLines.push(`    if (!_main_sm._done) ${this._asyncMainPollFn}(&_main_sm);`);
      for (const t of bgT) {
        this._output.lateLines.push(`    if (${t.slot}_started && !${t.slot}._done) ${t.pollFn}(&${t.slot});`);
      }
      // #338: park until a watched socket fd is ready (select, 10 ms cap).
      if (this._stdNetImported) {
        this._output.lateLines.push(`    if (tsc_net_wait_pending()) tsc_net_wait();`);
      }
      this._output.lateLines.push(`    if (_main_sm._done${allDone ? ` && ${allDone}` : ''}) { uv_idle_stop(h); uv_stop(h->loop); }`);
      this._output.lateLines.push(`}`);
    }
    _pushSection(this._output.lateLines, parts);

    {
      const mainSig = this._useArgcArgv ? 'int main(int argc, char **argv)' : 'int main(void)';
      parts.push(`${mainSig} {`);
      parts.push(`${this.ind()}TSC_INIT();`);
      // Call dep module init functions (runtime-initialized static vars)
      for (const fn of this._depInitFns) {
        parts.push(`${this.ind()}${fn}();`);
      }
      if (this._useArgcArgv) {
        parts.push(`${this.ind()}Array_string _argv = tsc_make_argv(argc, argv);`);
      }
      parts.push(...this.mainStmts.map((s: string) => s.startsWith('#') ? s : this.ind() + s));
      // #403: background cooperative tasks join every driver loop — the
      // program does not exit while a spawned task is still alive.
      const bg = this._bgTasks ?? [];
      const bgAlive = bg.map((t: BgTaskInfo) => `(${t.slot}_started && !${t.slot}._done)`).join(' || ');
      const bgPolls = (ind: string): string[] =>
        bg.map((t: BgTaskInfo) => `${ind}if (${t.slot}_started && !${t.slot}._done) ${t.pollFn}(&${t.slot});`);
      // #338: net driver hook — park in select() while any socket fd sits in
      // the wait-set. Emitted only when std/net is imported: non-net programs
      // keep byte-identical output (the symbols live in std/net.h).
      const netWaitPolls = (ind: string): string[] =>
        this._stdNetImported ? [`${ind}if (tsc_net_wait_pending()) tsc_net_wait();`] : [];
      // Cooperative scheduler loop for @static tasks
      if (this._staticTasks?.length) {
        const I = this.ind();
        if (this._staticTasks.length === 1) {
          const t = this._staticTasks[0];
          parts.push(`${I}while (!_${t.name}_instance._done${bg.length ? ` || ${bgAlive}` : ''}) {`);
          parts.push(`${I}    ${t.pollFn}(&_${t.name}_instance);`);
          for (const l of bgPolls(`${I}    `)) parts.push(l);
          for (const l of netWaitPolls(`${I}    `)) parts.push(l);
          parts.push(`${I}}`);
        } else {
          const cond = this._staticTasks.map((t: StaticTask) => `!_${t.name}_instance._done`).join(' || ');
          parts.push(`${I}while (${cond}${bg.length ? ` || ${bgAlive}` : ''}) {`);
          for (const t of this._staticTasks) {
            parts.push(`${I}    if (!_${t.name}_instance._done) ${t.pollFn}(&_${t.name}_instance);`);
          }
          for (const l of bgPolls(`${I}    `)) parts.push(l);
          for (const l of netWaitPolls(`${I}    `)) parts.push(l);
          parts.push(`${I}}`);
        }
      }
      // Async main bootstrap
      if (this._asyncMainPollFn) {
        const I = this.ind();
        if (this._asyncName === 'libuv' && (bg.length || this._stdNetImported)) {
          // #403 libuv driver: the callback (in lateLines above) polls the
          // main machine and every task slot; _main_sm is a static global
          // so the callback can see it. #338: also used for std/net programs
          // without background tasks — TSC_RUN_ASYNC cannot carry the net
          // wait hook (see the lateLines comment above).
          parts.push(`${I}uv_loop_t *_loop = uv_default_loop();`);
          parts.push(`${I}uv_idle_t _idle_h;`);
          parts.push(`${I}uv_idle_init(_loop, &_idle_h);`);
          parts.push(`${I}uv_idle_start(&_idle_h, _tsc_bg_uv_idle_cb);`);
          parts.push(`${I}uv_run(_loop, UV_RUN_DEFAULT);`);
          parts.push(`${I}uv_loop_close(_loop);`);
        } else if (bg.length) {
          parts.push(`${I}${this._asyncMainStateType} _main_sm = {0};`);
          parts.push(`${I}while (!_main_sm._done || ${bgAlive}) {`);
          parts.push(`${I}    if (!_main_sm._done) ${this._asyncMainPollFn}(&_main_sm);`);
          for (const l of bgPolls(`${I}    `)) parts.push(l);
          for (const l of netWaitPolls(`${I}    `)) parts.push(l);
          parts.push(`${I}}`);
        } else {
          parts.push(`${I}${this._asyncMainStateType} _main_sm = {0};`);
          if (this._asyncName === 'libuv') {
            parts.push(`${I}TSC_RUN_ASYNC(${this._asyncMainStateType}, ${this._asyncMainPollFn}, &_main_sm);`);
          } else {
            parts.push(`${I}while (!_main_sm._done) {`);
            parts.push(`${I}    ${this._asyncMainPollFn}(&_main_sm);`);
            for (const l of netWaitPolls(`${I}    `)) parts.push(l);
            parts.push(`${I}}`);
          }
        }
      }
      // Emit cleanup in reverse registration order (LIFO)
      const mainLevel = this._blockCleanupStack[0];
      for (let i = mainLevel.list.length - 1; i >= 0; i--) {
        parts.push(`${this.ind()}${mainLevel.list[i]};`);
      }
      if (this._hasExplicitMain) {
        if (this._explicitMainThrows) {
          const unwrap = `_unwrap_main`;
          parts.push(`${this.ind()}${this._explicitMainResultType} ${unwrap} = _tsc_main();`);
          const panicMsg = _mainPanicMsg;
          parts.push(`${this.ind()}if (!${unwrap}.ok) { tsc_panic("E409", ${panicMsg}); }`);
          if (this._explicitMainRetType === 'void') {
            parts.push(`${this.ind()}return 0;`);
          } else {
            parts.push(`${this.ind()}return ${unwrap}.value;`);
          }
        } else if (this._explicitMainRetType === 'void') {
          parts.push(`${this.ind()}_tsc_main();`);
          parts.push(`${this.ind()}return 0;`);
        } else {
          parts.push(`${this.ind()}return _tsc_main();`);
        }
      } else {
        parts.push(`${this.ind()}return 0;`);
      }
      parts.push('}');
    }
    return parts.join('\n') + '\n';
  }

  addTop(line: string) { this._output.addTop(line); }
  addTypeDecl(line: string) { this._output.addTypeDecl(line); }
  addLambda(line: string) { this._output.addLambda(line); }
  addLate(line: string) { this._output.addLate(line); }

  // Delegating methods: types/helpers → functional
  _cTypeBytes(ct: string) { return helpers._cTypeBytes(this, ct); }
  _stackSizeOf(ct: string) { return helpers._stackSizeOf(this, ct); }
  cTypeToIdent(ctype: string) { return helpers.cTypeToIdent(this, ctype); }
  ctypeToTsName(ctype: string) { return helpers.ctypeToTsName(this, ctype); }
  _numericTypeInfo(ct: string) { return helpers._numericTypeInfo(this, ct); }
  _isSafeWidening(src: string, dst: string) { return helpers._isSafeWidening(this, src, dst); }
  _arrIdentToCType(ident: string) { return helpers._arrIdentToCType(this, ident); }
  _arrayElemIdent(et: string) { return helpers._arrayElemIdent(this, et); }
  _mapSuffix(ctype: string) { return helpers._mapSuffix(this, ctype); }
  _ensureMapStruct(suffix: string) { return helpers._ensureMapStruct(this, suffix); }
  _ensureMapEntry(suffix: string, kCType: string, vCType: string) { return helpers._ensureMapEntry(this, suffix, kCType, vCType); }
  _ensureRefArrayStruct(arrName: string, et: string) { return helpers._ensureRefArrayStruct(this, arrName, et); }
  _ensureArrayStruct(arrName: string, et: string) { return helpers._ensureArrayStruct(this, arrName, et); }
  _ensureArrayFreeMacro(elemIdent: string, arrName: string, et: string) { return helpers._ensureArrayFreeMacro(this, elemIdent, arrName, et); }
  _ensureArrayEqFunction(arrName: string, et: string) { return helpers._ensureArrayEqFunction(this, arrName, et); }
  _ensureArrayPushMacro(elemIdent: string, arrName: string, et: string) { return helpers._ensureArrayPushMacro(this, elemIdent, arrName, et); }
  _ensureArrayCreateMacro(elemIdent: string, arrName: string, et: string) { return helpers._ensureArrayCreateMacro(this, elemIdent, arrName, et); }
  _ensureArrayGetCheckedMacro(elemIdent: string, arrName: string, et: string) { return helpers._ensureArrayGetCheckedMacro(this, elemIdent, arrName, et); }
  _ensureArraySetCheckedMacro(elemIdent: string, arrName: string, et: string) { return helpers._ensureArraySetCheckedMacro(this, elemIdent, arrName, et); }
  _ensureArraySetLengthCheckedMacro(elemIdent: string, arrName: string, et: string) { return helpers._ensureArraySetLengthCheckedMacro(this, elemIdent, arrName, et); }
  _isOptType(elemType: string) { return helpers._isOptType(this, elemType); }
  _wrapOptValue(cExpr: string, exprNode: Expression, elemType: string) { return helpers._wrapOptValue(this, cExpr, exprNode, elemType); }
  _ensureOptArrayMacros(elemIdent: string, arrName: string, et: string) { return helpers._ensureOptArrayMacros(this, elemIdent, arrName, et); }
  _ensureArrayPopMacro(elemIdent: string, arrName: string, et: string) { return helpers._ensureArrayPopMacro(this, elemIdent, arrName, et); }
  _ensureOptStruct(optName: string, ctype: string) { return helpers._ensureOptStruct(this, optName, ctype); }
  _ensureSliceStruct(slName: string, etC: string, mutable = false) { return helpers._ensureSliceStruct(this, slName, etC, mutable); }
  _ensureSliceU8Struct() { return helpers._ensureSliceU8Struct(this); }
  _ensureOptRefStruct(optName: string, ctype: string) { return helpers._ensureOptRefStruct(this, optName, ctype); }
  _ensureUnknownStruct() { return helpers._ensureUnknownStruct(this); }
  _tsNameToTypeId(tsName: string) { return helpers._tsNameToTypeId(this, tsName); }
  _tsNameToCType(tsName: string) { return helpers._tsNameToCType(this, tsName); }
  _unknownPackerFor(ctype: string) { return helpers._unknownPackerFor(this, ctype); }
  _unknownGetterFor(ctype: string) { return helpers._unknownGetterFor(this, ctype); }
  _ensureUnknownPackerArray(elemIdent: string, arrName: string, et: string) { return helpers._ensureUnknownPackerArray(this, elemIdent, arrName, et); }
  _ensureUnknownPackerClass(className: string) { return helpers._ensureUnknownPackerClass(this, className); }
  _ensureGroupByMapStruct(etIdent: string, etCType: string) { return helpers._ensureGroupByMapStruct(this, etIdent, etCType); }
  _emitArrayMacro(macroName: string, lines: string[]) { return helpers._emitArrayMacro(this, macroName, lines); }
  _arrElem(etC: string) { return helpers._arrElem(this, etC); }
  _ensureArrayMapMacro(fromEt: string, toEt: string, fromCType: string, toCType: string) { return helpers._ensureArrayMapMacro(this, fromEt, toEt, fromCType, toCType); }
  _ensureArrayFlatMapMacro(fromEt: string, toEt: string, fromCType: string, toCType: string) { return helpers._ensureArrayFlatMapMacro(this, fromEt, toEt, fromCType, toCType); }
  _ensureArrayFilterMacro(et: string, etC: string) { return helpers._ensureArrayFilterMacro(this, et, etC); }
  _ensureArrayForeachMacro(et: string, etC: string) { return helpers._ensureArrayForeachMacro(this, et, etC); }
  _ensureArrayReduceMacro(et: string, toEt: string, etC: string, toCType: string, isRight: boolean) { return helpers._ensureArrayReduceMacro(this, et, toEt, etC, toCType, isRight); }
  _ensureArrayEveryMacro(et: string, etC: string) { return helpers._ensureArrayEveryMacro(this, et, etC); }
  _ensureArraySomeMacro(et: string, etC: string) { return helpers._ensureArraySomeMacro(this, et, etC); }
  _ensureArrayFindMacro(et: string, etC: string, isLast: boolean) { return helpers._ensureArrayFindMacro(this, et, etC, isLast); }
  _ensureArrayFindIndexMacro(et: string, etC: string, isLast: boolean) { return helpers._ensureArrayFindIndexMacro(this, et, etC, isLast); }
  _ensureArrayIncludesMacro(et: string, etC: string) { return helpers._ensureArrayIncludesMacro(this, et, etC); }
  _ensureArrayIndexOfMacro(et: string, etC: string, isLast: boolean) { return helpers._ensureArrayIndexOfMacro(this, et, etC, isLast); }
  _ensureArrayConcatMacro(et: string, etC: string) { return helpers._ensureArrayConcatMacro(this, et, etC); }
  _ensureArraySliceMacro(et: string, etC: string) { return helpers._ensureArraySliceMacro(this, et, etC); }
  _ensureArrayCloneMacro(et: string, node: unknown) { return helpers._ensureArrayCloneMacro(this, et, node); }
  _arrayCloneCall(argType: string, arrC: string, node: unknown) { return helpers._arrayCloneCall(this, argType, arrC, node); }
  _ensureArrayFlatMacro(et: string, etC: string) { return helpers._ensureArrayFlatMacro(this, et, etC); }
  _ensureArrayAtMacro(et: string, etC: string) { return helpers._ensureArrayAtMacro(this, et, etC); }
  _ensureArrayWithMacro(et: string, etC: string) { return helpers._ensureArrayWithMacro(this, et, etC); }
  _ensureArrayToReversedMacro(et: string, etC: string) { return helpers._ensureArrayToReversedMacro(this, et, etC); }
  _ensureArrayToSplicedMacro(et: string, etC: string) { return helpers._ensureArrayToSplicedMacro(this, et, etC); }
  _ensureArrayKeysMacro(et: string, etC: string) { return helpers._ensureArrayKeysMacro(this, et, etC); }
  _ensureArrayValuesMacro(et: string, etC: string) { return helpers._ensureArrayValuesMacro(this, et, etC); }
  _ensureArrayReverseMacro(et: string, etC: string) { return helpers._ensureArrayReverseMacro(this, et, etC); }
  _ensureArrayFillMacro(et: string, etC: string) { return helpers._ensureArrayFillMacro(this, et, etC); }
  _ensureArrayResizeMacro(et: string, etC: string) { return helpers._ensureArrayResizeMacro(this, et, etC); }
  _ensureArrayReallocateMacro(et: string, etC: string) { return helpers._ensureArrayReallocateMacro(this, et, etC); }
  _ensureArraySpliceMacro(et: string, etC: string) { return helpers._ensureArraySpliceMacro(this, et, etC); }
  _ensureArrayShiftMacro(et: string, etC: string) { return helpers._ensureArrayShiftMacro(this, et, etC); }
  _ensureArrayUnshiftMacro(et: string, etC: string) { return helpers._ensureArrayUnshiftMacro(this, et, etC); }
  _ensureArrayRemoveMacro(et: string, etC: string) { return helpers._ensureArrayRemoveMacro(this, et, etC); }
  _ensureArraySetMacro(et: string, etC: string) { return helpers._ensureArraySetMacro(this, et, etC); }


  // Delegating methods: genericsFns
  callGeneric(name: string, typeArgs: TypeAnn[], args: Argument[], lines: string[], depth: number) { return genericsFns.callGeneric(this, name, typeArgs, args, lines, depth); }
  inferObjLitType(node: ObjLit) { return genericsFns.inferObjLitType(this, node); }
  substType(typeNode: TypeAnn | null | undefined, subst: Map<string, string>) { return genericsFns.substType(this, typeNode, subst); }
  substNode(node: unknown, subst: Map<string, string>) { return genericsFns.substNode(this, node, subst); }
  emitMonoFunc(tmpl: FuncDecl, monoName: string, subst: Map<string, string>) { return genericsFns.emitMonoFunc(this, tmpl, monoName, subst); }
  emitMonoClass(tmpl: ClassDecl, monoName: string, subst: Map<string, string>) { return genericsFns.emitMonoClass(this, tmpl, monoName, subst); }
  computeMonoName(name: string, typeArgs: TypeAnn[]) { return genericsFns.computeMonoName(this, name, typeArgs); }
  ensureMonoClass(name: string, typeArgs: TypeAnn[]) { return genericsFns.ensureMonoClass(this, name, typeArgs); }
  monoGenericAlias(node: TypeAnn, name: string, typeArgs: TypeAnn[]) { return genericAliasFns.monoGenericAlias(this, node, name, typeArgs); }

  // Delegating methods: miscFns
  newToC(node: New, lines: string[], depth: number) { return miscFns.newToC(this, node, lines, depth); }
  hoistArrow(node: Arrow | FuncExpr, retType: string | null | undefined, hint?: unknown) { return miscFns.hoistArrow(this, node, retType, hint); }
  _scanReturnExpr(node: unknown) { return miscFns._scanReturnExpr(this, node); }
  inferArrowReturn(node: Arrow | FuncExpr) { return miscFns.inferArrowReturn(this, node); }
  varDecl(qualifier: string, ctype: string, name: string) { return miscFns.varDecl(this, qualifier, ctype, name); }
  arrowParamTypes(node: Arrow) { return miscFns.arrowParamTypes(this, node); }
  arrayLitToC(node: ArrayLit, _elemType: string, lines: string[], depth: number) { return miscFns.arrayLitToC(this, node, _elemType, lines, depth); }
  arrayLitSize(node: ArrayLit) { return miscFns.arrayLitSize(this, node); }
  _isHeapStringInit(node: Expression | null) { return miscFns._isHeapStringInit(this, node); }
  _rhsIsBorrow(node: Expression | null | undefined): boolean { return miscFns._rhsIsBorrow(this, node); }
  _templateToC(node: TemplateLit, lines: string[], depth: number) { return miscFns._templateToC(this, node, lines, depth); }
  _findFreeVars(body: Expression | Block | null, paramNames: string[], selfName: string | null) { return miscFns._findFreeVars(this, body, paramNames, selfName); }
  hoistClosure(arrowNode: Arrow | FuncExpr, varName: string | null) { return miscFns.hoistClosure(this, arrowNode, varName); }
  plainFnToClosure(sym: SymbolInfo) { return miscFns.plainFnToClosure(this, sym); }
  envFnToPlainAdapter(fnName: string, ret: string, paramCts: string[]) { return miscFns.envFnToPlainAdapter(this, fnName, ret, paramCts); }
  // Env allocation fn: static free-list pool on allocator:"static" targets
  // (TSC_EMBEDDED runtime branch), fail-fast heap wrappers elsewhere.
  _envAlloc(): string { return this._optsAllocator === 'static' ? 'tsc_env_alloc' : 'tsc_malloc'; }
  _emitIterableImpl(className: string, iterMethod: IterMethod, elemCType: string) { return miscFns._emitIterableImpl(this, className, iterMethod, elemCType); }
  _emitPromiseTypedef(promiseType: string, innerType: string, errType?: string) { return miscFns._emitPromiseTypedef(this, promiseType, innerType, errType); }
  _emitSpawnBlock(varName: string | null, body: Stmt | Expression, throwsTypes: TypeAnn[] | null, lines: string[], depth: number) { return miscFns._emitSpawnBlock(this, varName, body, throwsTypes, lines, depth); }
  _collectFreeVars(lambda: { params: Param[]; body: Block | Expression | null }) { return miscFns._collectFreeVars(this, lambda); }
  _avrSleepModeToC(node: Expression) { return miscFns._avrSleepModeToC(this, node); }

  // Delegating methods: exprFns
  exprToC(node: Expression, lines: string[] = [], depth: number = 0) { return exprFns.exprToC(this, node, lines, depth); }
  _truthyToC(node: Expression, lines: string[] = [], depth: number = 0) { return exprFns._truthyToC(this, node, lines, depth); }
  _charCode(raw: string) { return exprFns._charCode(this, raw); }
  _charLiteralToSTR_LIT(value: string) { return exprFns._charLiteralToSTR_LIT(this, value); }
  _stringLiteralToByte(node: Literal) { return exprFns._stringLiteralToByte(this, node); }
  literalToC(node: Literal) { return exprFns.literalToC(this, node); }
  literalToCTyped(node: Literal, ctype: string) { return exprFns.literalToCTyped(this, node, ctype); }
  _checkLiteralFitsType(node: Expression, ctype: string) { return exprFns._checkLiteralFitsType(this, node, ctype); }
  constVal(node: Expression) { return exprFns.constVal(this, node); }
  tryConstMixedBinary(node: Binary, targetCtype: string, lines: string[], depth: number) { return exprFns.tryConstMixedBinary(this, node, targetCtype, lines, depth); }
  binaryWidened(node: Binary, targetCtype: string, lines: string[], depth: number) { return exprFns.binaryWidened(this, node, targetCtype, lines, depth); }
  binaryToC(node: Binary, lines: string[], depth: number) { return exprFns.binaryToC(this, node, lines, depth); }
  _hasFloatVar(node: Expression) { return exprFns._hasFloatVar(this, node); }
  isStringExpr(node: Expression) { return exprFns.isStringExpr(this, node); }
  _derefStringPtr(node: Expression, cexpr: string) { return exprFns._derefStringPtr(this, node, cexpr); }
  _flattenStringConcat(node: Expression) { return exprFns._flattenStringConcat(this, node); }
  _stringConcatChain(operands: Expression[], lines: string[], depth: number) { return exprFns._stringConcatChain(this, operands, lines, depth); }
  unaryToC(node: Unary, lines: string[], depth: number) { return exprFns.unaryToC(this, node, lines, depth); }
  assignToC(node: Assign, lines: string[], depth: number) { return exprFns.assignToC(this, node, lines, depth); }

  // Delegating methods: stmtFns
  visitBlock(block: Block, lines: string[], depth: number) {
    const _savedActiveEnv = this._activeEnv;
    stmtFns.visitBlock(this, block, lines, depth);
    this._activeEnv = _savedActiveEnv;
  }
  // #471: visit a FUNCTION body block (never a nested if/loop block). Runs
  // scanVarHoist on it first — the hoist hook in stmtFns.visitBlock consumes
  // the target, emits the zero-init pre-declarations and defines the
  // symbols — then visits normally. The module-level _varHoistPreDecls map
  // (set in visitProgram) is saved/restored so interleaved fn emissions
  // during Phase B don't clobber it for the module's own demotes.
  visitFnBody(body: Block, lines: string[], depth: number) {
    const _savedHoist = this._varHoistPreDecls;
    this._varHoistPreDecls = new Map();
    this._fnBodyScanTarget = body;
    try {
      this.visitBlock(body, lines, depth);
    } finally {
      this._fnBodyScanTarget = null;
      this._varHoistPreDecls = _savedHoist;
    }
  }
  _preScanNestedFns(block: Block, lines: string[], depth: number): (() => void) | null { return miscFns.preScanNestedFns(this, block, lines, depth); }
  visitStmtInMain(node: Stmt) { return stmtFns.visitStmtInMain(this, node); }
  visitStmt(node: Stmt, lines: string[], depth: number) { return stmtFns.visitStmt(this, node, lines, depth); }
  visitStmtOrBlock(node: Stmt, lines: string[], depth: number) { return stmtFns.visitStmtOrBlock(this, node, lines, depth); }

  // Delegating methods: stmtSubFns
  _visitVarDecl(node: VarDecl, lines: string[], depth: number) { return stmtSubFns._visitVarDecl(this, node, lines, depth); }
  _visitVarDestruct(node: Parameters<typeof stmtSubFns._visitVarDestruct>[1], lines: string[], depth: number) { return stmtSubFns._visitVarDestruct(this, node, lines, depth); }
  _emitRetainIfNeeded(valC: string, valNode: Expression, p: (s: string) => void) { return stmtSubFns._emitRetainIfNeeded(this, valC, valNode, p); }
  _wrapErrForCaller(throwsCtx: Parameters<typeof stmtSubFns._wrapErrForCaller>[1], errExpr: string, calleeSym: SymbolInfo | null, emit?: (s: string) => void) { return stmtSubFns._wrapErrForCaller(this, throwsCtx, errExpr, calleeSym, emit); }
  _visitControlFlow(node: Stmt, lines: string[], depth: number) { return stmtSubFns._visitControlFlow(this, node, lines, depth); }
  _validateSwitchFallthrough(node: Switch) { return stmtSubFns._validateSwitchFallthrough(this, node); }
  _isSimpleCType(ct: string) { return stmtSubFns._isSimpleCType(this, ct); }
  _emitMatchCore(discriminant: Expression, cases: MatchCase[], hasParens: boolean, discC: string, discType: string, resultType: string, resultVar: string, lines: string[], depth: number) { return stmtSubFns._emitMatchCore(this, discriminant, cases, hasParens, discC, discType, resultType, resultVar, lines, depth); }
  emitMatchVarDecl(node: VarDecl, lines: string[], depth: number) { return stmtSubFns.emitMatchVarDecl(this, node, lines, depth); }
  _matchExprToC(node: Match, lines: string[], depth: number) { return stmtSubFns._matchExprToC(this, node, lines, depth); }
  _emitTryCatchResult(node: TryCatch, tryStmts: Stmt[], callStmt: Stmt, lines: string[], depth: number) { return stmtSubFns._emitTryCatchResult(this, node, tryStmts, callStmt, lines, depth); }
  _emitCatchBodies(catches: CatchClause[], resName: string, calleeSym: SymbolInfo | null, lines: string[], depth: number) { return stmtSubFns._emitCatchBodies(this, catches, resName, calleeSym, lines, depth); }
  emitPropagateVarDecl(node: VarDecl, lines: string[], depth: number) { return stmtSubFns.emitPropagateVarDecl(this, node, lines, depth); }
  _matchPatternBindings(pattern: MatchPattern, discC: string, discType: string) { return stmtSubFns._matchPatternBindings(this, pattern, discC, discType); }
  _matchPatternCond(pattern: MatchPattern, discC: string, discType: string | null, enumDef: Parameters<typeof stmtSubFns._matchPatternCond>[4]) { return stmtSubFns._matchPatternCond(this, pattern, discC, discType, enumDef); }
  emitSelectVarDecl(node: VarDecl, lines: string[], depth: number) { return stmtSubFns.emitSelectVarDecl(this, node, lines, depth); }

  // Delegating methods: asyncFns
  _initAsync() { return asyncFns._initAsync(this); }
  _asyncRetType(rt: TypeAnn | null) { return asyncFns._asyncRetType(this, rt); }
  _isInlinableConst(init: Parameters<typeof asyncFns._isInlinableConst>[1]) { return asyncFns._isInlinableConst(this, init); }
  _constLiteralC(init: Parameters<typeof asyncFns._constLiteralC>[1]) { return asyncFns._constLiteralC(this, init); }
  _awaitInfoOf(awaitNode: Await) { return asyncFns._awaitInfoOf(this, awaitNode); }
  _scanAsyncBody(params: Param[], body: Block | null) { return asyncFns._scanAsyncBody(this, params, body); }
  _scanExprIdents(node: Expression | Stmt | null | undefined, touch: (name: string) => void) { return asyncFns._scanExprIdents(this, node, touch); }
  _livenessScan(body: Block | null, localVarNames: Set<string>) { return asyncFns._livenessScan(this, body, localVarNames); }
  _genLivenessScan(body: Block | null, localVarNames: Set<string>) { return asyncFns._genLivenessScan(this, body, localVarNames); }
  _collectAwaitStates(body: Block | null) { return asyncFns._collectAwaitStates(this, body); }
  _checkDeferredPromiseSingleUse(body: Block | null) { return asyncFns._checkDeferredPromiseSingleUse(this, body); }
  _topBlank(arr?: Parameters<typeof asyncFns._topBlank>[1]) { return asyncFns._topBlank(this, arr); }
  _emitStructMultiline(name: string, fields: string[]) { return asyncFns._emitStructMultiline(this, name, fields); }
  _emitStructCompact(name: string, fields: string[]) { return asyncFns._emitStructCompact(this, name, fields); }
  _emitTopFn(sig: string, bodyLines: string[]) { return asyncFns._emitTopFn(this, sig, bodyLines); }
  emitAsyncFunc(node: FuncDecl, opts?: { thisClassName?: string }) { return asyncFns.emitAsyncFunc(this, node, opts); }
  _buildAsyncPoll(body: Block | null) { return asyncFns._buildAsyncPoll(this, body); }
  _emitAsyncStmtList(stmts: Stmt[], lines: string[], actx: Parameters<typeof asyncFns._emitAsyncStmtList>[3], I: string) { return asyncFns._emitAsyncStmtList(this, stmts, lines, actx, I); }
  _emitAsyncWhile(s: While, remainingStmts: Stmt[], lines: string[], actx: Parameters<typeof asyncFns._emitAsyncWhile>[4], I: string) { return asyncFns._emitAsyncWhile(this, s, remainingStmts, lines, actx, I); }
  _emitAsyncDoWhile(s: DoWhile, remainingStmts: Stmt[], lines: string[], actx: Parameters<typeof asyncFns._emitAsyncDoWhile>[4], I: string) { return asyncFns._emitAsyncDoWhile(this, s, remainingStmts, lines, actx, I); }
  _emitAsyncFor(s: For, remainingStmts: Stmt[], lines: string[], actx: Parameters<typeof asyncFns._emitAsyncFor>[4], I: string) { return asyncFns._emitAsyncFor(this, s, remainingStmts, lines, actx, I); }
  _emitAsyncForOf(s: ForOf, remainingStmts: Stmt[], lines: string[], actx: Parameters<typeof asyncFns._emitAsyncForOf>[4], I: string) { return asyncFns._emitAsyncForOf(this, s, remainingStmts, lines, actx, I); }
  _emitAsyncTransition(lines: string[], actx: Parameters<typeof asyncFns._emitAsyncTransition>[2], I: string) { return asyncFns._emitAsyncTransition(this, lines, actx, I); }
  _checkAwaitTarget(awaitNode: Parameters<typeof asyncFns._checkAwaitTarget>[1]) { return asyncFns._checkAwaitTarget(this, awaitNode); }
  _emitAsyncStmt(s: Stmt, lines: string[], actx: Parameters<typeof asyncFns._emitAsyncStmt>[3], I: string) { return asyncFns._emitAsyncStmt(this, s, lines, actx, I); }
  _emitAsyncRegStmt(stmt: Stmt, lines: string[], actx: Parameters<typeof asyncFns._emitAsyncRegStmt>[3], I: string) { return asyncFns._emitAsyncRegStmt(this, stmt, lines, actx, I); }
  _emitAsyncSwitch(node: Switch, lines: string[], actx: Parameters<typeof asyncFns._emitAsyncSwitch>[3], I: string) { return asyncFns._emitAsyncSwitch(this, node, lines, actx, I); }
  _selfE(expr: Expression | null | undefined, out?: { pre?: string[]; post?: string[] }) { return asyncFns._selfE(this, expr, out); }
  emitGeneratorFunc(node: FuncDecl) { return asyncFns.emitGeneratorFunc(this, node); }
  _buildGenNext(body: Block | null, yieldType: string, resultType: string, hasThrows: boolean, resultCt: string | null) { return asyncFns._buildGenNext(this, body, yieldType, resultType, hasThrows, resultCt); }
  _emitGenStmtList(stmts: Parameters<typeof asyncFns._emitGenStmtList>[1], lines: string[], gctx: Parameters<typeof asyncFns._emitGenStmtList>[3], I: string, yieldType: string, resultType: string, hasThrows: boolean, resultCt: string | null, zeroVal: string) { return asyncFns._emitGenStmtList(this, stmts, lines, gctx, I, yieldType, resultType, hasThrows, resultCt, zeroVal); }
  _emitGenStmt(s: Parameters<typeof asyncFns._emitGenStmt>[1], lines: string[], gctx: Parameters<typeof asyncFns._emitGenStmt>[3], I: string, yieldType: string, resultType: string, hasThrows: boolean, resultCt: string | null, zeroVal: string) { return asyncFns._emitGenStmt(this, s, lines, gctx, I, yieldType, resultType, hasThrows, resultCt, zeroVal); }
  _emitGenRegStmt(stmt: Parameters<typeof asyncFns._emitGenRegStmt>[1], lines: string[], I: string) { return asyncFns._emitGenRegStmt(this, stmt, lines, I); }

  // Delegating methods: callsFns
  mathCall(prop: string, args: Argument[], lines: string[], depth: number, node?: Call) { return callsFns.mathCall(this, prop, args, lines, depth, node); }
  jsonCall(prop: string, typeArgs: TypeAnn[], args: Argument[], lines: string[], depth: number, node?: Call) { return callsFns.jsonCall(this, prop, typeArgs, args, lines, depth, node); }
  labelUsed(node: unknown, label: string, kind: string) { return callsFns.labelUsed(this, node, label, kind); }
  isBareLiteralNumber(expr: Expression) { return callsFns.isBareLiteralNumber(this, expr); }
  bareNumberValue(expr: Expression) { return callsFns.bareNumberValue(this, expr); }
  _dispatchBuiltin(node: Call, lines: string[], depth: number) { return callsFns._dispatchBuiltin(this, node, lines, depth); }
  callToC(node: Call, lines: string[], depth: number) { return callsFns.callToC(this, node, lines, depth); }
  _dispatchArrayStatic(node: Call, lines: string[], depth: number) { return callsFns._dispatchArrayStatic(this, node, lines, depth); }
  _dispatchObjectStatic(node: Call, lines: string[], depth: number) { return callsFns._dispatchObjectStatic(this, node, lines, depth); }
  _dispatchGroupBy(node: Call, lines: string[], depth: number) { return callsFns._dispatchGroupBy(this, node, lines, depth); }
  _dispatchConcurrency(node: Call, lines: string[], depth: number) { return callsFns._dispatchConcurrency(this, node, lines, depth); }
  consoleCall(method: string, args: Argument[], lines: string[], depth: number) { return callsFns.consoleCall(this, method, args, lines, depth); }
  _dispatchConversion(node: Call, lines: string[], depth: number) { return callsFns._dispatchConversion(this, node, lines, depth); }
  methodCall(callee: Member, args: Argument[], lines: string[], depth: number) { return callsFns.methodCall(this, callee, args, lines, depth); }
  argsToC(args: Argument[], lines: string[], depth: number, paramTypes?: (string | null | undefined)[] | null, opts?: { moveResult?: boolean }) { return callsFns.argsToC(this, args, lines, depth, paramTypes, opts); }
  _moveMarkOwnedArgs(args: Argument[], paramTypes: (string | null | undefined)[], lines: string[], depth: number) { return callsFns._moveMarkOwnedArgs(this, args, paramTypes, lines, depth); }
  _resolveMarkableParams(params: { name: string; typeAnn?: TypeAnn | null }[] | null | undefined) { return callsFns._resolveMarkableParams(this, params); }
  _getIfaceParamName(typeAnn: TypeAnn | null | undefined) { return callsFns._getIfaceParamName(this, typeAnn); }
  _extractCallbackFn(arg: Argument, lines: string[], depth: number) { return callsFns._extractCallbackFn(this, arg, lines, depth); }
  _ensureImplicitVtable(className: string, ifaceName: string) { return callsFns._ensureImplicitVtable(this, className, ifaceName); }
  _dispatchStdLib(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdLib(this, node, lines, depth); }
  _dispatchStdIo(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdIo(this, node, lines, depth); }
  _dispatchStdHal(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdHal(this, node, lines, depth); }
  _dispatchStdBlob(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdBlob(this, node, lines, depth); }
  _dispatchStdUrl(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdUrl(this, node, lines, depth); }
  _dispatchStdSignal(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdSignal(this, node, lines, depth); }
  _dispatchStdWs(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdWs(this, node, lines, depth); }
  _dispatchStdNet(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdNet(this, node, lines, depth); }
  _dispatchStdFs(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdFs(this, node, lines, depth); }
  _dispatchStdTemporal(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdTemporal(this, node, lines, depth); }
  _dispatchStdBuffer(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdBuffer(this, node, lines, depth); }
  _dispatchStdDataView(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdDataView(this, node, lines, depth); }
  _dvOp(_dvName: string, base: string, I: string, dir: string, type: string, le: boolean, args: Argument[], lines: string[], depth: number, _dvSym: SymbolInfo) { return callsFns._dvOp(this, _dvName, base, I, dir, type, le, args, lines, depth, _dvSym); }
  _dispatchStdHashMap(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdHashMap(this, node, lines, depth); }
  _dispatchStdSet(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdSet(this, node, lines, depth); }
  _dispatchStdTasks(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdTasks(this, node, lines, depth); }
  _dispatchStdRegex(node: Call, lines: string[], depth: number) { return callsFns._dispatchStdRegex(this, node, lines, depth); }

  // Delegating methods: topLevelFns
  visitClassDecl(node: ClassDecl) { return topLevelFns.visitClassDecl(this, node); }
  _emitPoolClass(name: string, poolDec: Decorator, node: ClassDecl) { return topLevelFns._emitPoolClass(this, name, poolDec, node); }
  _ensurePoolAlloc(className: string) { return topLevelFns._ensurePoolAlloc(this, className); }
  _ensurePoolDrop(className: string) { return topLevelFns._ensurePoolDrop(this, className); }
  _markHeapClass(name: string, node: ClassDecl) { return topLevelFns._markHeapClass(this, name, node); }
  _markArenaClass(name: string) { return topLevelFns._markArenaClass(this, name); }
  _heapDeathDrop(className: string, ptrExpr: string) { return topLevelFns._heapDeathDrop(this, className, ptrExpr); }
  _classHasInheritance(cBase: string | null | undefined) { return topLevelFns._classHasInheritance(this, cBase); }
  emitVtableConstant(className: string, ifaceName: string, classNode: ClassDecl | null = null) { return topLevelFns.emitVtableConstant(this, className, ifaceName, classNode); }
  _getStringFields(className: string) { return topLevelFns._getStringFields(this, className); }
  _ensureClassFree(className: string) { return topLevelFns._ensureClassFree(this, className); }
  _classCloneable(className: string) { return topLevelFns._classCloneable(this, className); }
  _ensureClassClone(className: string, node: unknown) { return topLevelFns._ensureClassClone(this, className, node); }
  _classRetainCalls(className: string, varC: string) { return topLevelFns._classRetainCalls(this, className, varC); }
  _analyzeClassDecorator(decFn: Parameters<typeof topLevelFns._analyzeClassDecorator>[1]) { return topLevelFns._analyzeClassDecorator(this, decFn); }
  _deepSubstOrigApply(node: unknown, replacement: Expression, isVoid = false) { return topLevelFns._deepSubstOrigApply(this, node, replacement, isVoid); }
  _substituteInAst(node: unknown, bindings: Map<string, Expression>) { return topLevelFns._substituteInAst(this, node, bindings); }
  _hasOrigApplyDeep(node: unknown) { return topLevelFns._hasOrigApplyDeep(this, node); }
  _isOrigApply(stmt: unknown) { return topLevelFns._isOrigApply(this, stmt); }
  _analyzeDecorator(decFn: Parameters<typeof topLevelFns._analyzeDecorator>[1], factoryArgs: Expression[] | null = null) { return topLevelFns._analyzeDecorator(this, decFn, factoryArgs); }
  _extractLambdaBody(lambdaNode: Arrow | FuncExpr | null) { return topLevelFns._extractLambdaBody(this, lambdaNode); }
  _buildInnerCall(className: string, methodName: string, m: Method, isStatic: boolean) { return topLevelFns._buildInnerCall(this, className, methodName, m, isStatic); }
  _emitDecoratedMethod(className: string, m: Parameters<typeof topLevelFns._emitDecoratedMethod>[2], isStatic: boolean, explicitImplements: TypeRef[], decs: Decorator[]) { return topLevelFns._emitDecoratedMethod(this, className, m, isStatic, explicitImplements, decs); }
  _emitDecoratorWrapperFn(className: string, m: Method, isStatic: boolean, wrapperName: string, innerName: string, analysis: Parameters<typeof topLevelFns._emitDecoratorWrapperFn>[6], d: Decorator, decIdx: number, totalDecs: number) { return topLevelFns._emitDecoratorWrapperFn(this, className, m, isStatic, wrapperName, innerName, analysis, d, decIdx, totalDecs); }
  _emitDecoratedStandaloneFunc(node: FuncDecl, decs: Decorator[]) { return topLevelFns._emitDecoratedStandaloneFunc(this, node, decs); }
  emitMethod(className: string, m: Parameters<typeof topLevelFns.emitMethod>[2], isStatic: boolean, explicitImplements: TypeRef[] = []) { return topLevelFns.emitMethod(this, className, m, isStatic, explicitImplements); }
  visitTopLevel(node: Stmt) { return topLevelFns.visitTopLevel(this, node); }
  ensureFuncPrototype(sym: Parameters<typeof topLevelFns.ensureFuncPrototype>[1], funcName: string) { return topLevelFns.ensureFuncPrototype(this, sym, funcName); }
  /**
   * Forward-reference resolution (#295 v2a): if `name` is a top-level function
   * not yet processed, emit it right now (its C definition addTop's before the
   * current caller, whose own definition is pushed after its body is built).
   * Returns true if the name now resolves (scope symbol or generic template).
   */
  tryPullPendingFunc(name: string): boolean {
    if (!this._pendingFuncs) return false;
    const group = this._pendingFuncs.get(name);
    if (!group) return false;
    this._pendingFuncs.delete(name);
    // A pull can fire while a nested body build is in progress (deeper scope
    // stack). Top-level function definitions must land in the global scope —
    // emit with the transient scopes detached, then restore.
    const savedScopes = this.scopes.splice(1);
    try {
      // Overload signatures first: visitFuncDecl reads _pendingOverloads when
      // emitting the implementation.
      const kindOf = (node: Stmt): string => (node.kind === 'Export' ? (node.decl as Stmt | undefined)?.kind ?? '' : node.kind);
      for (const node of group) {
        if (kindOf(node) === 'FuncOverload') {
          this._processedTopLevel.add(node);
          this.visitTopLevel(node);
        }
      }
      for (const node of group) {
        if (kindOf(node) !== 'FuncOverload') {
          this._processedTopLevel.add(node);
          this.visitTopLevel(node);
        }
      }
    } finally {
      this.scopes.push(...savedScopes);
    }
    return !!this.lookup(name) || this._genericFuncs.has(name);
  }
  visitDeclareModule(node: DeclareModule) { return topLevelFns.visitDeclareModule(this, node); }
  visitDeclareConst(node: DeclareConst) { return topLevelFns.visitDeclareConst(this, node); }
  visitDeclareFunction(node: DeclareFunction) { return topLevelFns.visitDeclareFunction(this, node); }
  visitEnum(node: Enum) { return topLevelFns.visitEnum(this, node); }
  visitGlobalVar(node: VarDecl) { return topLevelFns.visitGlobalVar(this, node); }
  visitFuncDecl(node: FuncDecl, isTopLevel = false, isExported = false) { return topLevelFns.visitFuncDecl(this, node, isTopLevel, isExported); }
  emitFuncBody(funcName: string, body: Block | null, params: Param[], retType: string, className: string | null = null, isMoveMethod = false, isMut = false, throwsCtx: ThrowsCtx | null = null, isNever = false) { return topLevelFns.emitFuncBody(this, funcName, body, params, retType, className, isMoveMethod, isMut, throwsCtx, isNever); }
  visitExtensionFunc(node: ExtensionFunc) { return topLevelFns.visitExtensionFunc(this, node); }
  visitProgram(ast: Program) { return topLevelFns.visitProgram(this, ast); }
  visitInterface(node: Interface) { return topLevelFns.visitInterface(this, node); }
  visitTypeAlias(node: TypeAlias) { return topLevelFns.visitTypeAlias(this, node); }
  getStructFields(typeName: string) { return topLevelFns.getStructFields(this, typeName); }
  flattenUnion(typeAnn: TypeAnn) { return topLevelFns.flattenUnion(this, typeAnn); }
  isStringLiteralUnion(typeAnn: TypeAnn | null | undefined) { return topLevelFns.isStringLiteralUnion(this, typeAnn); }
  getStringLiteralMembers(typeAnn: TypeAnn | null | undefined) { return topLevelFns.getStringLiteralMembers(this, typeAnn); }

}

export type CodeGenContext = Context;

import * as topLevelFns from './codegen/top-level/index.js';
import * as stmtFns from './codegen/stmt.js';
import * as stmtSubFns from './codegen/stmt/index.js';
import * as callsFns from './codegen/calls/index.js';
import * as asyncFns from './codegen/async/index.js';
import type { SpawnInfo, FieldInfo } from './codegen/async/scan.js';
import { LANGUAGE_BUILTINS } from './stdlib-registry.js';
import * as exprFns from './codegen/expr/index.js';
import * as miscFns from './codegen/misc/index.js';
import type { IterMethod } from './codegen/misc/emit-helpers.js';
import * as genericsFns from './codegen/generics.js';
import * as genericAliasFns from './codegen/types/generic-alias.js';
import * as helpers from './codegen/types/helpers.js';
import * as resolveFns from './codegen/types/resolve.js';
import * as inferFns from './codegen/types/infer.js';
