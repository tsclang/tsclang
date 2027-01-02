// Pre-codegen semantic checks (#208).
//
// Runs after parsing and import resolution, before codegen. Catches classes
// of errors that must not leak to the C compiler:
//   E121 unknown type name           — annotations referencing undeclared types
//   E122 undeclared identifier       — value uses with no visible declaration
//   E123 duplicate declaration       — same-scope name collisions (TS rules)
//   E124 type mismatch in initializer — literal vs primitive annotation
//
// Model: two namespaces.
//   Type space (a file-level Set of names) is position-insensitive — types are
//   hoisted, forward and mutual references are legal (cf. recursive type
//   aliases). Value space is a scope chain with positions: let/const/var obey
//   the temporal dead zone within one execution context (#333 — var follows
//   let; codegen emits in source order and cannot deliver TS var-hoisting),
//   while uses inside a nested function body are deferred and never
//   position-checked (TS semantics — the function may run after the
//   declaration).
//
// The pass is deliberately conservative: constructs it cannot model precisely
// (Match patterns, `declare module` bodies, raw C) are skipped rather than
// guessed at — a false positive here would reject valid TS-style code (П2).

import type {
  Program, Stmt, Expression, TypeAnn, Param, Block, ClassMember, MatchCase,
  VarDestructObj, VarDestructArr,
} from '@tsclang/ast';
import { TscError } from './error.js';
import { DIAGNOSTICS, substituteParams } from './diagnostics.js';
import { isPrimitive } from './types.js';
import { LANGUAGE_BUILTINS } from './stdlib-registry.js';
import { lex as _lexSnippet } from './lexer.js';
import { parse as _parseSnippet } from './parser.js';

const MAX_ERRORS = 10;

// Type names the compiler resolves natively besides primitives
// (see codegen/types/resolve.ts). Kept in sync manually — resolve.ts is the
// authority; a name missing here would produce a false E121.
const BUILTIN_TYPE_NAMES = new Set([
  'null', 'undefined', 'number', 'bool', 'String', 'this',
  'Arc', 'Weak', 'Ref', 'Mut', 'Array', 'ReadonlyArray', 'Map',
  'Scalar', 'Date', 'Arena', 'AbortController', 'AbortSignal', 'AsyncMutex',
  'Generator', 'Readonly', 'Atomic', 'Channel', 'Signal', 'Promise',
  'volatile', 'Volatile', 'Slice', 'MutSlice', 'Partial', 'Pick', 'Omit',
  // TS utility types resolved by the compiler (types/ utilities).
  'Awaited', 'Record', 'Required', 'NonNullable', 'Parameters',
  'ReturnType', 'Exclude', 'Extract',
  // Global value types usable in annotations (Error instances, generators).
  'Error', 'AsyncGenerator',
  // Decorator protocol types (compiler-provided, no import needed).
  'MethodDesc', 'FunctionDesc', 'PropertyDescriptor',
  // Concurrency: AtomicArray type + memory-ordering enums.
  'AtomicArray',
  // #338: net runtime structs are annotatable (per-connection handler
  // params `sock: TscSocket`); resolve.ts maps them 1:1 to the C names.
  'TscSocket', 'TscTcpServer',
]);

const INT_TYPES = new Set(['i8', 'i16', 'i32', 'i64', 'u8', 'u16', 'u32', 'u64', 'usize', 'isize']);

// Copy-by-value scalar primitives (#292): Ref/Mut over a STANDALONE one is
// rejected with E128 — such a borrow would target a copied value, not borrowed
// memory. Slot borrows inside complex types (`Ref<i32> = arr[0]`) stay legal,
// hence the check is position-aware (here), not resolve-level. Unlike the E106
// Arc/Weak COPY_ONLY set, decimals (d8–d64) and bigint are included: the
// criterion here is "copied scalar", not "meaningless under Arc".
const PRIM_BORROW_DENY = new Set([
  'i8', 'i16', 'i32', 'i64', 'u8', 'u16', 'u32', 'u64', 'f32', 'f64',
  'd8', 'd16', 'd32', 'd64', 'boolean', 'usize', 'isize', 'char', 'number', 'bigint',
]);

// Compiler-native constructors usable without import (`new Arc<T>(…)`,
// `new Channel<T>(…)`). Mirror of BUILTIN_TYPE_NAMES for the value space —
// LANGUAGE_BUILTINS (stdlib-registry) covers the non-generic globals.
// Numeric type names double as parsing namespaces (`i32.parse`, `d8.parse`).
const BUILTIN_VALUE_NAMES = new Set([
  'Arc', 'Weak', 'Ref', 'Mut', 'Channel', 'Signal', 'Scalar', 'Generator',
  'AbortController', 'AbortSignal', 'AsyncMutex',
  'i8', 'i16', 'i32', 'i64', 'u8', 'u16', 'u32', 'u64',
  'f32', 'f64', 'd8', 'd16', 'd32', 'd64', 'usize', 'isize',
  // Concurrency natives: AtomicArray ctor + memory-ordering enum namespaces.
  'AtomicArray', 'LoadOrdering', 'StoreOrdering', 'RmwOrdering',
  // Readonly wrapper ctor, select() primitive, Thread namespace, Buffer/Blob natives.
  'Readonly', 'select', 'Thread', 'Buffer', 'Blob',
]);

interface Pos { line?: number; col?: number }

interface DeclEntry {
  kind: string;       // VarDecl varKind | 'FuncDecl' | 'FuncOverload' | 'ClassDecl' | …
  line: number;
  col: number;
  hoisted: boolean;   // functions, imports — usable before their position
  pre?: boolean;      // pre-scan entry: silently re-declared when the walk reaches the statement
}

interface Scope {
  parent: Scope | null;
  vars: Map<string, DeclEntry>;
  isFunction: boolean; // function body / module root — `var` and TDZ boundary
}

interface DecoratorLike { name: string; args?: Expression[] }
interface SigLike { params?: Param[]; returnType?: TypeAnn | null }

/** One destructuring binding item — obj form `{name, alias?, defaultVal?}`,
 *  array form `{name?, rest?, defaultVal?}`, holes arrive as null. */
interface PatternItem {
  name?: string;
  alias?: string;
  defaultVal?: Expression | null;
  default?: Expression;
  rest?: boolean;
  pattern?: unknown;
}

/** Import names arrive as plain strings (simple imports) or {name, alias?}. */
function importLocalName(n: string | { name: string; alias?: string }): string {
  return typeof n === 'string' ? n : (n.alias ?? n.name);
}

/** True for numeric literal text that denotes a float ("2.0", "1e3", ".5"). */
function isFloatLiteralText(value: string): boolean {
  const t = value.trim();
  if (/^0[xX]/.test(t) || /^0[bB]/.test(t) || /^0[oO]/.test(t)) return false;
  return /[.eE]/.test(t);
}

/**
 * Run pre-codegen semantic checks over a parsed program.
 * Throws `{ isTscErrorBag: true, errors: TscError[] }` on failure — the same
 * protocol as the parse-error bag, consumed by the CLI reporter and the test
 * engine without special-casing. Returns semantic warnings on success (none
 * currently — W013 retired with shared-cell closures, #295 v2c).
 */
export function checkSemantics(ast: Program, filename: string, src: string, opts?: { strict?: string[] | null; defaultNumber?: string; entryFile?: boolean }): TscError[] {
  const checker = new SemanticChecker(filename, src, new Set(opts?.strict ?? []), opts?.defaultNumber, opts?.entryFile ?? false);
  checker.run(ast);
  if (checker.errors.length > 0) {
    throw { isTscErrorBag: true, errors: checker.errors };
  }
  return checker.warnings;
}

class SemanticChecker {
  errors: TscError[] = [];
  warnings: TscError[] = [];
  private typeNames = new Set<string>();        // file-level type space
  private root: Scope;
  private scope: Scope;
  private typeParams = new Set<string>();       // active generic params

  constructor(private filename: string, private src: string, private strictRules: Set<string> = new Set(), private defaultNumber: string | null = null, private entryFile: boolean = false) {
    this.root = { parent: null, vars: new Map(), isFunction: true };
    this.scope = this.root;
    // safe-math injects MathError as the overflow error type.
    if (this.strictRules.has('safe-math')) this.typeNames.add('MathError');
  }

  run(ast: Program): void {
    if (this.entryFile) this.checkExplicitMainCall(ast.body ?? []);
    this.collectTypeNames(ast);
    this.preDeclareStmts(ast.body);
    for (const s of ast.body ?? []) this.stmt(s);
  }

  // #297: an explicit top-level 'main();' in the entry file would be inlined
  // next to the automatic entry call — every side effect runs twice. The
  // auto-call exists only for a non-async, non-generator 'main' (mirrors the
  // codegen condition), so only that declaration arms the check; an async
  // main gets no auto-call and its explicit top-level call is the only run.
  // Recursion inside main, calls from other functions, 'main' as a value and
  // an imported 'main' (no own declaration → no auto-call) stay legal.
  private checkExplicitMainCall(body: Stmt[]): void {
    let hasMain = false;
    let call: Stmt | null = null;
    for (const s of body) {
      const d = s.kind === 'Export' ? (s as { decl?: Stmt }).decl ?? s : s;
      if (d.kind === 'FuncDecl') {
        const fn = d as { name?: string; async?: boolean; generator?: boolean };
        if (fn.name === 'main' && !fn.async && !fn.generator) hasMain = true;
      }
      if (!call && s.kind === 'ExprStmt') {
        const e = (s as { expr?: { kind?: string; callee?: { kind?: string; name?: string } } }).expr;
        if (e?.kind === 'Call' && e.callee?.kind === 'Ident' && e.callee.name === 'main') call = s;
      }
    }
    if (hasMain && call) this.error('E424', call, {});
  }

  // ── Type space ────────────────────────────────────────────────────────────

  private collectTypeNames(ast: Program): void {
    for (const s of ast.body ?? []) this.collectTypeName(s);
  }

  private collectTypeName(s: Stmt): void {
    switch (s.kind) {
      case 'ClassDecl': case 'Interface': case 'Enum': case 'TypeAlias':
      case 'DeclareConst':
        this.typeNames.add(s.name);
        return;
      case 'Import':
        for (const n of s.names ?? []) this.typeNames.add(importLocalName(n));
        return;
      case 'Export':
        return this.collectTypeName(s.decl);
      default:
        return; // DeclareModule bodies are opaque — skipped
    }
  }

  private isKnownTypeName(name: string): boolean {
    return isPrimitive(name) || BUILTIN_TYPE_NAMES.has(name)
      || this.typeNames.has(name) || this.typeParams.has(name);
  }

  private type(t: TypeAnn | null | undefined): void {
    if (!t) return;
    switch (t.kind) {
      case 'TypeRef':
        if (!this.isKnownTypeName(t.name)) this.error('E121', t, { name: t.name });
        for (const a of t.typeArgs ?? []) this.type(a);
        return;
      case 'TypeUnion':
        for (const m of t.types ?? []) this.type(m);
        return;
      case 'TypeFunc':
        for (const p of t.params ?? []) this.type(p);
        this.type(t.ret);
        for (const x of t.throwsTypes ?? []) this.type(x);
        return;
      case 'TypeArray':
        return this.type(t.element);
      case 'TypePointer':
        return this.type(t.pointee);
      case 'TypeLiteral':
        return;
      case 'TypeTuple':
        for (const e of t.elements ?? []) this.type(e.type);
        return;
      case 'TypeObject':
        for (const f of t.fields ?? []) this.type(f.typeAnn);
        return;
      case 'TypeKeyOf':
        return this.type(t.target);
      case 'TypeTypeof':
        // `typeof x` names a value binding; resolve without position (types
        // are lazily evaluated, the value may be declared later).
        if (!this.isDeclaredAnywhere(t.name) && !LANGUAGE_BUILTINS.has(t.name)) {
          this.error('E121', t, { name: t.name });
        }
        return;
      case 'TypeFixedArray':
        return this.type(t.element);
      default:
        return;
    }
  }

  // ── Value space ───────────────────────────────────────────────────────────

  private pushScope(isFunction: boolean): Scope {
    this.scope = { parent: this.scope, vars: new Map(), isFunction };
    return this.scope;
  }

  private popScope(): void {
    this.scope = this.scope.parent ?? this.root;
  }

  private declare(name: string, kind: string, node: Pos, hoisted = false, hoistFnScope = false, fromPre = false): void {
    if (!name || name === '*') return;
    let target = this.scope;
    if (hoistFnScope) {
      // `var` binds to the nearest function/module scope (TS hoisting).
      while (!target.isFunction && target.parent) target = target.parent;
    }
    const existing = target.vars.get(name);
    if (fromPre) {
      // Hoisting pre-scan: first binding wins, silently. Conflicts (real
      // duplicates) are reported when the walk re-declares at statement position.
      if (existing) return;
      target.vars.set(name, { kind, line: node?.line ?? 0, col: node?.col ?? 0, hoisted, pre: true });
      return;
    }
    if (existing && !existing.pre && !this.isLegalRedeclare(existing.kind, kind)) {
      this.error('E123', node, { name });
      return; // first binding wins — avoid cascading E123 on the same name
    }
    target.vars.set(name, { kind, line: node?.line ?? 0, col: node?.col ?? 0, hoisted });
  }

  /**
   * Hoisting pre-scan (#295 v2a): declare direct-child bindings of a statement
   * list before the walk enters it, mirroring TS hoisting —
   * - functions/classes/enums/imports: hoisted (usable before their position)
   * - let/const: NOT hoisted (TDZ still applies via the position check in
   *   resolveIdent), but visible to nested function bodies (deferred execution).
   * - var: fully hoisted (#471, TS parity) — an early read/write resolves as
   *   ok, and codegen delivers the semantics with a zero-init pre-declaration
   *   at function/module top (misc/var-hoist.ts), demoting each source
   *   declaration to an assignment. Redeclaration is legal
   *   (isLegalRedeclare var+var).
   * Straight-line code keeps declare-before-use; only forward references from
   * deferred contexts (function bodies) and hoisted kinds become legal.
   */
  private preDeclareStmts(list: Stmt[] | null | undefined): void {
    for (const raw of list ?? []) {
      const s = (raw?.kind === 'Export' ? raw.decl : raw) as Stmt | null | undefined;
      if (!s) continue;
      switch (s.kind) {
        case 'FuncDecl':
          this.declare(s.name, 'FuncDecl', s, true, false, true);
          continue;
        case 'FuncOverload':
          this.declare(s.name, 'FuncOverload', s, true, false, true);
          continue;
        case 'ClassDecl': case 'Enum': case 'DeclareConst': case 'DeclareFunction':
          this.declare(s.name, s.kind, s, true, false, true);
          continue;
        case 'Import':
          for (const n of s.names ?? []) this.declare(importLocalName(n), 'import', s, true, false, true);
          continue;
        case 'ExportFrom':
          // #425: a bare `export { x }` (source === null) re-exports an
          // existing binding — it introduces no new name, so it must not be
          // pre-declared (a hoisted FuncDecl collided as E123). Only a real
          // `export { x } from "..."` binds fresh import names.
          if (!s.source) continue;
          for (const n of s.names ?? []) this.declare(importLocalName(n), 'import', s, true, false, true);
          continue;
        case 'VarDecl':
          // #471: `var` is fully hoisted (TS): hoisted=true lifts the TDZ
          // position check in resolveIdent, and codegen delivers the
          // semantics via a zero-init pre-decl at fn/module top
          // (misc/var-hoist.ts) + source-order assignments. let/const keep
          // TDZ (hoisted=false).
          this.declare(s.name, s.varKind, s, s.varKind === 'var', s.varKind === 'var', true);
          continue;
        case 'VarDecls':
          for (const d of s.decls ?? []) {
            if (d.kind === 'VarDecl') {
              this.declare(d.name, d.varKind, d, d.varKind === 'var', d.varKind === 'var', true);
            } else if (d.kind === 'VarDestructObj' || d.kind === 'VarDestructArr') {
              // #473: multi-declarator `var a = 1, { x } = pt;`
              this.preDeclareDestruct(d);
            }
          }
          continue;
        case 'VarDestructObj': case 'VarDestructArr':
          // #473: `var { x } = p` / `var [a] = xs` binds each pattern name
          // as a fn-scoped var — pre-declare hoisted like a plain `var` so
          // an early use resolves; codegen's hoist scan delivers the
          // semantics (unhoistable cells — borrows, sources the scan cannot
          // type — report E430 there).
          this.preDeclareDestruct(s as VarDestructObj | VarDestructArr);
          continue;
        default:
          continue; // nested blocks (if/for/…): not hoisted — stage boundary
      }
    }
  }

  /** #473: pre-declare the pattern names of a `var` destructuring — obj
   *  flat {name, alias?} items / array {name?} items with holes — as
   *  fn-hoisted, the same pre-scan entry a plain `var` gets. */
  private preDeclareDestruct(s: VarDestructObj | VarDestructArr): void {
    if (s.varKind !== 'var') return;
    const items = (Array.isArray(s.pattern) ? s.pattern : []) as ({ alias?: string; name?: string } | null)[];
    for (const it of items) {
      if (!it || typeof it !== 'object') continue; // array holes
      const local = it.alias ?? it.name;
      if (local) this.declare(local, 'var', s, true, true, true);
    }
  }

  private isLegalRedeclare(oldKind: string, newKind: string): boolean {
    // #471: `var` redeclares freely at any function-scope position (TS
    // semantics) — the hoist scan (misc/var-hoist.ts) collapses the
    // declarations into a single pre-declared binding; codegen demotes each
    // source site to an assignment.
    if (oldKind === 'var' && newKind === 'var') return true;
    // Bodyless overload signatures pair freely with each other and with the
    // implementation; two full FuncDecls also form a legal overload set —
    // overload resolution (and E119 on ambiguity) is codegen's job.
    if (oldKind === 'FuncOverload' || newKind === 'FuncOverload') return true;
    if (oldKind === 'FuncDecl' && newKind === 'FuncDecl') return true;
    // TS declaration merging: interfaces merge with interfaces and classes.
    if (oldKind === 'Interface' && (newKind === 'Interface' || newKind === 'ClassDecl')) return true;
    if (oldKind === 'ClassDecl' && newKind === 'Interface') return true;
    return false;
  }

  /** ok | undeclared | tdz (used before declaration in the same context). */
  private resolveIdent(name: string, node: Pos): 'ok' | 'undeclared' | 'tdz' {
    let sc: Scope | null = this.scope;
    let crossedFn = false;
    while (sc) {
      const e = sc.vars.get(name);
      if (e) {
        // Deferred execution (inside a nested function body): the binding may
        // be initialized later at runtime — not a compile error in TS.
        if (e.hoisted || crossedFn) return 'ok';
        const l = node?.line ?? 0;
        const c = node?.col ?? 0;
        return (e.line < l || (e.line === l && e.col <= c)) ? 'ok' : 'tdz';
      }
      if (sc.isFunction) crossedFn = true;
      sc = sc.parent;
    }
    if (LANGUAGE_BUILTINS.has(name) || BUILTIN_VALUE_NAMES.has(name) || name === 'this') return 'ok';
    return 'undeclared';
  }

  private isDeclaredAnywhere(name: string): boolean {
    let sc: Scope | null = this.scope;
    while (sc) {
      if (sc.vars.has(name)) return true;
      sc = sc.parent;
    }
    return false;
  }

  // ── Diagnostics ───────────────────────────────────────────────────────────

  private error(code: 'E121' | 'E122' | 'E123' | 'E124' | 'E128' | 'E424', node: Pos, params: Record<string, string>): void {
    if (this.errors.length >= MAX_ERRORS) return;
    const d = DIAGNOSTICS[code];
    this.errors.push(new TscError(substituteParams(d.message, params), {
      filename: this.filename,
      line: node?.line ?? 0,
      col: node?.col ?? 0,
      src: this.src,
      code: d.code,
      title: d.title,
      help: d.help?.map((h) => substituteParams(h, params)),
      kind: 'error',
    }));
  }

  // E128 (#292): reject Ref/Mut applied to a standalone primitive. Position-
  // aware on purpose — `Ref<i32>` itself resolves fine because the legal
  // `const r: Ref<i32> = arr[0]` borrows an array slot; only the positions
  // where the borrow target IS the primitive binding are rejected: function
  // params, explicit closure captures, Ident-initialized locals. The error
  // points at the annotation (its node carries the position).
  private rejectPrimitiveBorrow(typeAnn: TypeAnn | null | undefined): void {
    if (!typeAnn || typeAnn.kind !== 'TypeRef') return;
    if (typeAnn.name !== 'Ref' && typeAnn.name !== 'Mut') return;
    const inner = typeAnn.typeArgs?.[0];
    if (!inner || inner.kind !== 'TypeRef') return;
    if (PRIM_BORROW_DENY.has(inner.name)) {
      this.error('E128', typeAnn, { type: inner.name });
    }
  }

  // #294/#295 v2c: W013 (snapshot-capture divergence warning) retired —
  // arrows now capture same-block primitives/strings through shared cells
  // (TS-true semantics), so the divergence the warning flagged no longer
  // exists. `warnings` stays in the API for future diagnostics.

  // ── Statements ────────────────────────────────────────────────────────────

  private stmts(list: Stmt[] | null | undefined): void {
    for (const s of list ?? []) this.stmt(s);
  }

  /** Visit a statement in its own scope (if/loop bodies, labeled targets). */
  private scopedStmt(st: Stmt | null | undefined): void {
    if (!st) return;
    this.pushScope(false);
    this.stmt(st);
    this.popScope();
  }

  private stmt(s: Stmt | null | undefined): void {
    if (!s || typeof s !== 'object') return;
    switch (s.kind) {
      case 'Import':
        for (const n of s.names ?? []) this.declare(importLocalName(n), 'import', s, true);
        return;
      case 'Export':
        return this.stmt(s.decl);
      case 'ExportFrom':
        if (!s.source) {
          // #425: a bare `export { x }` re-exports an existing local binding —
          // resolve the name instead of declaring it (P6: a typo'd name must
          // not slip through silently)
          for (const n of s.names ?? []) {
            // resolve the ORIGINAL name — the alias only renames the export
            const nm = typeof n === 'object' ? n.name : n;
            if (!this.isDeclaredAnywhere(nm) && !this.typeNames.has(nm) && !LANGUAGE_BUILTINS.has(nm)) {
              this.error('E122', s, { name: nm });
            }
          }
          return;
        }
        for (const n of s.names ?? []) this.declare(importLocalName(n), 'import', s, true);
        return;
      case 'VarDecls':
        for (const d of s.decls ?? []) this.stmt(d);
        return;
      case 'VarDecl':
        this.decorators(s.decorators);
        this.type(s.typeAnn);
        // E128: `const r: Ref<i32> = v` borrows the primitive binding itself;
        // `Ref<i32> = arr[0]` / `= obj.field` borrow a slot and stay legal —
        // hence only Ident-initialized locals are checked (#292).
        if (s.init?.kind === 'Ident') this.rejectPrimitiveBorrow(s.typeAnn);
        this.declare(s.name, s.varKind, s, false, s.varKind === 'var');
        this.expr(s.init);
        this.checkInitMismatch(s, s.name, s.typeAnn, s.init);
        return;
      case 'VarDestructObj': case 'VarDestructArr': {
        this.decorators((s as { decorators?: DecoratorLike[] }).decorators);
        this.type(s.typeAnn);
        // Parser emits `pattern` as a flat array of binding items — obj form
        // uses {name, alias?, defaultVal?}, array form {name?, rest?, defaultVal?} | null.
        this.declarePatternItems(s.pattern as unknown as PatternItem[]);
        this.expr(s.init);
        return;
      }
      case 'FuncDecl': {
        this.decorators(s.decorators);
        this.declare(s.name, 'FuncDecl', s, true);
        const savedTp = this.typeParams;
        this.typeParams = new Set([...savedTp, ...(s.typeParams ?? []).map((p) => p.name)]);
        this.pushScope(true);
        this.declareParams(s.params);
        this.type(s.returnType);
        for (const x of s.throwsTypes ?? []) this.type(x);
        if (s.body) { this.preDeclareStmts(s.body.body); this.stmts(s.body.body); }
        this.popScope();
        this.typeParams = savedTp;
        return;
      }
      case 'FuncOverload':
        this.declare(s.name, 'FuncOverload', s, true);
        for (const p of s.params ?? []) this.type(p.typeAnn);
        this.type(s.returnType);
        return;
      case 'ExtensionFunc': {
        this.pushScope(true);
        this.type(s.thisType);
        this.declareParams(s.params);
        this.type(s.returnType);
        if (s.body) { this.preDeclareStmts(s.body.body); this.stmts(s.body.body); }
        this.popScope();
        return;
      }
      case 'ClassDecl': {
        this.decorators(s.decorators);
        this.declare(s.name, 'ClassDecl', s, true);
        this.typeNames.add(s.name);
        const savedTp = this.typeParams;
        this.typeParams = new Set(s.typeParams ?? []);
        if (s.superClass && this.resolveIdent(s.superClass, s) === 'undeclared') {
          this.error('E122', s, { name: s.superClass });
        }
        for (const i of s.implements_ ?? []) this.type(i);
        // Members behave like deferred function contexts: field initializers
        // run in constructors, so outer bindings are not position-checked.
        this.pushScope(true);
        for (const m of s.members ?? []) this.classMember(m);
        this.popScope();
        this.typeParams = savedTp;
        return;
      }
      case 'Interface': {
        this.typeNames.add(s.name);
        const savedTp = this.typeParams;
        this.typeParams = new Set([...savedTp, ...(s.typeParams ?? [])]);
        for (const i of s.extends_ ?? []) this.type(i);
        for (const m of s.members ?? []) {
          const sig = m as unknown as SigLike;
          for (const p of sig.params ?? []) this.type(p.typeAnn);
          this.type(sig.returnType);
          this.type((m as unknown as { typeAnn?: TypeAnn | null }).typeAnn);
        }
        this.typeParams = savedTp;
        return;
      }
      case 'Enum': {
        this.declare(s.name, 'Enum', s, true);
        for (const m of s.members ?? []) this.expr(m.value);
        return;
      }
      case 'TypeAlias': {
        this.typeNames.add(s.name);
        const savedTp = this.typeParams;
        this.typeParams = new Set([...savedTp, ...(s.typeParams ?? [])]);
        this.type(s.typeAnn);
        this.typeParams = savedTp;
        return;
      }
      case 'DeclareConst':
        this.declare(s.name, 'DeclareConst', s, true);
        this.type(s.typeAnn);
        this.expr(s.init);
        return;
      case 'DeclareFunction':
        this.declare(s.name, 'DeclareFunction', s, true);
        for (const p of s.params ?? []) this.type(p.typeAnn);
        this.type(s.returnType);
        return;
      case 'DeclareModule': case 'DeclarePlatform': case 'Native':
        return; // opaque / raw C — skipped
      case 'Return':
        return this.expr(s.value);
      case 'If':
        this.expr(s.test);
        this.scopedStmt(s.consequent);
        this.scopedStmt(s.alternate ?? null);
        return;
      case 'For': {
        this.pushScope(false);
        this.stmt(s.init);
        this.expr(s.test);
        this.expr(s.update);
        this.scopedStmt(s.body);
        this.popScope();
        return;
      }
      case 'ForOf': case 'ForIn': {
        this.pushScope(false);
        this.forOfBinding(s.binding, s.varKind, s);
        this.expr(s.iterable);
        this.scopedStmt(s.body);
        this.popScope();
        return;
      }
      case 'While':
        this.expr(s.test);
        return this.scopedStmt(s.body);
      case 'DoWhile':
        this.expr(s.test);
        return this.scopedStmt(s.body);
      case 'Throw':
        return this.expr(s.value);
      case 'TryCatch': {
        this.pushScope(false);
        this.stmts(s.body?.body);
        this.popScope();
        for (const c of s.catches ?? []) {
          this.pushScope(false);
          this.type(c.typeAnn);
          if (c.param) this.declare(c.param, 'catch', {}, false);
          this.stmts(c.body?.body);
          this.popScope();
        }
        if (s.finally) {
          this.pushScope(false);
          this.stmts(s.finally.body);
          this.popScope();
        }
        return;
      }
      case 'Switch': {
        this.expr(s.discriminant);
        this.pushScope(false); // all cases share one block scope (TS)
        for (const c of s.cases ?? []) {
          this.expr(c.test);
          this.stmts(c.body);
        }
        this.popScope();
        return;
      }
      case 'Unsafe':
        this.pushScope(false);
        this.stmts(s.body?.body);
        this.popScope();
        return;
      case 'Spawn':
        // #403 call form: type the call's argument expressions; the async /
        // throws / void legality checks live in codegen (E415)
        if (s.call) { this.expr(s.call); return; }
        for (const t of s.throwsTypes ?? []) this.type(t);
        this.pushScope(true);
        this.stmts(s.body?.body);
        this.popScope();
        return;
      case 'Block':
        this.pushScope(false);
        this.stmts(s.body);
        this.popScope();
        return;
      case 'ExprStmt': {
        // `const k = keyof User` recovers into init=Ident('keyof') plus a
        // stray `User;` statement — a type name as a bare statement is never
        // a value use; codegen reports the keyof misuse itself (E414).
        if (s.expr?.kind === 'Ident' && this.typeNames.has((s.expr as { name: string }).name)) return;
        return this.expr(s.expr);
      }
      case 'Break': case 'Continue': case 'Noop':
        return;
      case 'Labeled':
        return this.scopedStmt(s.body);
      case 'Match':
        return this.match(s);
      default:
        return;
    }
  }

  private classMember(m: ClassMember | null | undefined): void {
    if (!m) return;
    if (m.kind === 'Field') {
      this.decorators(m.decorators);
      this.type(m.typeAnn);
      this.expr(m.init);
      if (typeof m.name === 'string') this.checkInitMismatch(m, m.name, m.typeAnn, m.init);
      return;
    }
    if (m.kind === 'Method') {
      this.decorators(m.decorators);
      const savedTp = this.typeParams;
      this.typeParams = new Set([...savedTp, ...(m.typeParams ?? [])]);
      this.pushScope(true);
      this.declareParams(m.params);
      this.type(m.returnType);
      for (const x of m.throwsTypes ?? []) this.type(x);
      if (m.body) { this.preDeclareStmts(m.body.body); this.stmts(m.body.body); }
      this.popScope();
      this.typeParams = savedTp;
      return;
    }
  }

  private declareParams(ps: Param[] | null | undefined): void {
    if (!ps) return;
    for (const p of ps) {
      this.type(p.typeAnn);
      this.rejectPrimitiveBorrow(p.typeAnn);
      // declarePatternItems declares the binding names and visits defaults.
      this.declarePatternItems(p.destructObj as unknown as PatternItem[]);
      this.declarePatternItems(p.destructArr as unknown as PatternItem[]);
    }
    // Declare all params before visiting defaults: `f(a = 1, b = a)` is legal.
    for (const p of ps) {
      if (p.name) this.declare(p.name, 'param', {}, true);
    }
    for (const p of ps) this.expr(p.defaultVal ?? p.default);
  }

  /** Declare binding names from any destructuring pattern shape (obj or array). */
  private declarePatternItems(items: unknown): void {
    if (!items) return;
    // `for (const {a} of xs)` wraps the same items under kind:'ObjPattern'.props
    // / kind:'ArrayPattern'.elems; `let {a} = o` passes the flat array directly.
    const list = Array.isArray(items)
      ? (items as (PatternItem | null)[])
      : ((items as { props?: unknown[]; elems?: unknown[] }).props
        ?? (items as { elems?: unknown[] }).elems
        ?? []) as (PatternItem | null)[];
    for (const it of list) {
      if (!it || typeof it !== 'object') continue; // array holes (`let [x, , y]`)
      const local = it.alias ?? it.name;
      if (local) this.declare(local, 'let', {}, false);
      this.expr(it.defaultVal ?? it.default);
      if (it.pattern && typeof it.pattern === 'object') this.declarePatternItems(it.pattern);
    }
  }

  private forOfBinding(b: unknown, varKind: string, node: Pos): void {
    const binding = b as { kind?: string; name?: string; typeAnn?: TypeAnn | null } | null | undefined;
    if (!binding) return;
    if (binding.kind === 'Ident') {
      this.type(binding.typeAnn);
      // #471: `var` loop bindings are function-scoped (TS) — the entry must
      // survive the loop's scope pop, so a use after the loop resolves (and
      // codegen's hoist scan reports E430 for the unhoistable for-of form).
      this.declare(binding.name ?? '', varKind, node, false, varKind === 'var');
    } else {
      // ObjPattern/ArrayPattern wrappers and flat arrays share one shape handler.
      this.declarePatternItems(b);
    }
  }

  private decorators(ds: DecoratorLike[] | null | undefined): void {
    for (const d of ds ?? []) for (const a of d.args ?? []) this.expr(a);
  }

  // ── Expressions ───────────────────────────────────────────────────────────

  private fnBody(body: Block | Expression | null | undefined): void {
    if (!body) return;
    if (body.kind === 'Block') {
      this.pushScope(false);
      this.preDeclareStmts(body.body);
      this.stmts(body.body);
      this.popScope();
    } else {
      this.expr(body);
    }
  }

  private match(m: { discriminant: Expression; cases: MatchCase[] | null }): void {
    this.expr(m.discriminant);
    for (const c of m.cases ?? []) {
      // Each case is its own scope; pattern bindings (MatchObjLit.fields,
      // MatchClass.fields, MatchIdent in tuples) are declared there.
      this.pushScope(false);
      this.declareMatchPattern(c.pattern);
      this.expr(c.guard);
      // Case bodies arrive as Block nodes smuggled through the Expression union.
      if (c.body && (c.body as unknown as { kind?: string }).kind === 'Block') {
        this.fnBody(c.body as unknown as Block);
      } else {
        this.expr(c.body);
      }
      this.popScope();
    }
  }

  /** Declare names introduced by a match pattern into the current case scope. */
  private declareMatchPattern(p: unknown): void {
    if (!p || typeof p !== 'object') return;
    const pat = p as { kind?: string; name?: string; fields?: unknown[]; elements?: unknown[]; patterns?: unknown[] };
    if (Array.isArray(pat.fields)) {
      for (const f of pat.fields) if (typeof f === 'string') this.declare(f, 'match-binding', {}, true);
    }
    if (pat.kind === 'MatchIdent' && typeof pat.name === 'string') {
      this.declare(pat.name, 'match-binding', {}, true);
    }
    for (const key of ['elements', 'patterns'] as const) {
      if (Array.isArray(pat[key])) for (const sub of pat[key]) this.declareMatchPattern(sub);
    }
  }

  /**
   * #470: re-parse a template interpolation's raw source and walk it as a
   * value expression. The snippet lexes with positions relative to itself
   * (starting at 1:1); rebase every node onto the part's absolute start so
   * resolveIdent's TDZ ordering and error carets point into the real file.
   * Malformed snippets are skipped — codegen re-parses the same src and
   * reports there, exactly as before.
   */
  private walkTemplateExpr(src: string, baseLine: number, baseCol: number): void {
    let expr: Expression | null = null;
    try {
      const toks = _lexSnippet(src, this.filename);
      const { ast, errors } = _parseSnippet(toks);
      if (errors.length > 0) return;
      expr = (((ast.body[0] as unknown as { expr?: Expression })?.expr)
        ?? (ast.body[0] as unknown as Expression)) ?? null;
    } catch { return; }
    if (!expr || typeof expr !== 'object') return;
    const rebase = (n: unknown): void => {
      if (!n || typeof n !== 'object') return;
      const node = n as { kind?: unknown; line?: number; col?: number };
      if (typeof node.kind === 'string') {
        if (typeof node.line === 'number' && node.line > 1) {
          node.line = baseLine + node.line - 1;
        } else {
          node.line = baseLine;
          node.col = baseCol + ((typeof node.col === 'number' ? node.col : 1) - 1);
        }
      }
      for (const v of Object.values(n as Record<string, unknown>)) {
        if (Array.isArray(v)) { for (const it of v) rebase(it); }
        else if (v && typeof v === 'object') rebase(v);
      }
    };
    rebase(expr);
    this.expr(expr);
  }

  private expr(e: Expression | null | undefined): void {
    if (!e || typeof e !== 'object') return;
    switch (e.kind) {
      case 'Literal':
        return;
      case 'TemplateLit':
        // #470: interpolation parts arrive as raw source ({kind:'expr', src});
        // re-parse and walk them so identifiers inside ${…} get the same
        // E122/TDZ treatment as outside a template. String parts are inert.
        for (const p of e.parts ?? []) {
          const part = p as { kind?: string; src?: string; line?: number; col?: number };
          if (part && part.kind === 'expr' && part.src) {
            this.walkTemplateExpr(part.src, part.line ?? e.line ?? 1, part.col ?? e.col ?? 1);
          }
        }
        return;
      case 'Ident':
        // `keyof T` in value position is reported by codegen (E414); its
        // argument is a type name, not a value reference.
        if (e.name === 'keyof') return;
        if (this.resolveIdent(e.name, e) !== 'ok') this.error('E122', e, { name: e.name });
        return;
      case 'Member': case 'OptChain':
        return this.expr(e.object);
      case 'Call':
        if (e.callee?.kind === 'Ident' && (e.callee as { name: string }).name === 'keyof') return;
        this.expr(e.callee);
        for (const a of e.args ?? []) this.expr(a?.expr);
        for (const t of e.typeArgs ?? []) this.type(t);
        return;
      case 'New':
        if (e.name && this.resolveIdent(e.name, e) === 'undeclared') this.error('E122', e, { name: e.name });
        if (e.callee) this.expr(e.callee);
        for (const a of e.args ?? []) this.expr(a?.expr);
        for (const t of e.typeArgs ?? []) this.type(t);
        return;
      case 'Index':
        this.expr(e.object);
        this.expr(e.index);
        return;
      case 'RangeIndex':
        this.expr(e.object);
        this.expr(e.start);
        this.expr(e.end);
        return;
      case 'Binary':
        this.expr(e.left);
        this.expr(e.right);
        return;
      case 'Unary':
        if ((e.op === '++pre' || e.op === '--pre' || e.op === '++post' || e.op === '--post')
          && e.expr?.kind === 'Ident') {
          // binding write — no snapshot tracking since W013 retired (#295 v2c)
        }
        return this.expr(e.expr);
      case 'Ternary':
        this.expr(e.cond);
        this.expr(e.yes);
        this.expr(e.no);
        return;
      case 'Assign':
        this.expr(e.left);
        this.expr(e.right);
        return;
      case 'Cast':
        this.expr(e.expr);
        this.type(e.castType);
        return;
      case 'ArrayLit':
        for (const el of e.elems ?? []) this.expr(el?.expr);
        return;
      case 'ObjLit':
        for (const p of e.props ?? []) {
          if (p.key && typeof p.key === 'object') this.expr(p.key as Expression);
          this.expr(p.value);
          this.expr(p.expr);
        }
        return;
      case 'NonNull': case 'Propagate': case 'Typeof': case 'Await': case 'Drop':
        return this.expr((e as unknown as { expr: Expression }).expr);
      case 'Yield':
        return this.expr((e as unknown as { value?: Expression }).value);
      case 'Arrow': {
        this.pushScope(true);
        // E128: an explicit `[a: Ref<number>]` capture borrows the primitive
        // binding itself — rejected (#292). CaptureInfo is {name, typeAnn}.
        for (const cap of e.captures as unknown as { typeAnn?: TypeAnn | null }[] ?? []) {
          this.rejectPrimitiveBorrow(cap?.typeAnn);
        }
        this.declareParams(e.params);
        this.type(e.returnType);
        this.fnBody(e.body);
        this.popScope();
        return;
      }
      case 'FuncExpr': {
        this.pushScope(true);
        if (e.name) this.declare(e.name, 'FuncExpr', e, true);
        this.declareParams(e.params);
        this.type(e.returnType);
        this.stmts(e.body?.body);
        this.popScope();
        return;
      }
      case 'Match':
        return this.match(e);
      case 'Spawn':
        if (e.call) { this.expr(e.call); return; }
        for (const t of e.throwsTypes ?? []) this.type(t);
        this.pushScope(true);
        this.stmts(e.body?.body);
        this.popScope();
        return;
      case 'RawC':
        return;
      default:
        return;
    }
  }

  // ── E124: literal vs annotation ───────────────────────────────────────────

  /**
   * Check a Literal initializer against a primitive TypeRef annotation.
   * Only the cases the old pipeline let leak to gcc: kind mismatches
   * (number↔boolean↔string), float literals into integer types, char range
   * and multi-character strings. Range checks like `i8 = 256` stay in E101.
   */
  private checkInitMismatch(node: Pos, name: string, typeAnn: TypeAnn | null | undefined, init: Expression | null | undefined): void {
    if (!typeAnn || typeAnn.kind !== 'TypeRef' || !init) return;
    const target = typeAnn.name;
    // 'number' is not in PRIMITIVE_MAP (it resolves via defaultNumber), but
    // it is still a primitive target: 'let x: number = true' must be E124
    // (TS2322 parity), not fall through to codegen as `double x = true`
    if (target !== 'number' && !isPrimitive(target)) return;
    // any/unknown accept every literal kind by design.
    if (target === 'any' || target === 'unknown') return;

    let lit = init;
    if (init.kind === 'Unary' && init.op === '-') {
      const inner = init.expr;
      if (inner && inner.kind === 'Literal' && (inner.litType === 'number' || inner.litType === 'bigint')) lit = inner;
      else return;
    }
    if (lit.kind !== 'Literal') return;

    const err = (literal: string) => this.error('E124', node, { name, type: target, literal });
    switch (lit.litType) {
      case 'bigint':
        // n-suffixed literals are only meaningful for the 64-bit integer types;
        // 'number' resolves through defaultNumber first (with i64 default,
        // `let a: number = 42n` is a plain int64 init, not a mismatch)
        {
          const target0 = target === 'number' ? (this.defaultNumber ?? 'f64') : target;
          return target0 === 'i64' || target0 === 'u64' ? undefined : err('bigint');
        }
      case 'number': {
        if (target === 'boolean' || target === 'string') return err('number');
        if (target === 'char') {
          if (isFloatLiteralText(lit.value)) return err('float');
          const n = Number(lit.value);
          if (!Number.isInteger(n) || n < 0 || n > 255) return err('out-of-range number');
          return;
        }
        // Integer-valued float text ("2.0", "1e3") has no E100 (fractional)
        // counterpart — E124 owns it. Truly fractional values stay with E100.
        if (INT_TYPES.has(target) && isFloatLiteralText(lit.value) && Number.isInteger(Number(lit.value))) {
          return err('float');
        }
        return;
      }
      case 'bool':
        return target === 'boolean' ? undefined : err('boolean');
      case 'string': {
        if (target === 'string') return;
        // char/u8 accept single-character strings; multi-char and empty are
        // owned by E102 (codegen) which reports richer context.
        if (target === 'char' || target === 'u8') return;
        return err('string');
      }
      case 'char':
        // A char literal also initializes u8 (unsigned char) — same width.
        return target === 'char' || target === 'u8' ? undefined : err('char');
      default:
        return; // 'null' etc. — owned by other checks (E116 and friends)
    }
  }
}
