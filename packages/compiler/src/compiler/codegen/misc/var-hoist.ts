import type { CodeGenContext } from '../../codegen.js';
import type {
  Stmt, Expression, VarDecl, VarDecls, Block, If, For, ForOf, ForIn, While, DoWhile,
  Switch, TryCatch, Labeled, Unsafe, Spawn, ClassDecl, Match, Return, Throw, ExprStmt,
  VarDestructObj, VarDestructArr, Ident, Member, Call, New, Index, RangeIndex, Binary,
  Ternary, Assign, Cast, ArrayLit, ObjLit, Typeof, Yield, Arrow, FuncExpr, Literal, TypeAnn,
  TemplateLit,
} from '@tsclang/ast';

// #471 — `var` hoisting scan.
//
// TS semantics: a `var` binding is function/module-scoped and reads as a zero
// value before its declaration line runs. TSClang delivers this in C by
// pre-declaring the variable at the top of the enclosing function (or as a
// zero-init static at module level) and demoting every source `var x = e` to
// a plain assignment in source order. That translation is only sound for a
// subset of shapes, so this scan decides per name:
//
//   1. Is hoisting needed at all? A `var` declared once and used only after
//      its declaration (in C-visible scopes) compiles exactly like today —
//      no pre-declaration, no demote.
//   2. Is the needed hoist supportable? Owned storage (String, arrays,
//      classes, pointers), for-of/for-in bindings, volatile registers and
//      names captured by nested functions cannot be replaced by a zero-init
//      cell — those trip E430 instead of silently miscompiling.
//
// The scan never calls ctx.inferType on init expressions: inferType pulls
// pending function bodies into C output (ordering side effects). Call
// inits take the return type from the symbol table or the pending AST
// declaration — the _inferNoPull convention (top-level/dispatch.ts).

interface HoistDecl {
  node: VarDecl;        // source declaration (position/annotation/init); for-of stores the loop node; #473: VarDestruct stores the destructuring node
  path: object[];       // Block/Switch node chain from the fn/module top (node identity)
  isFor: boolean;       // classic `for (var i = 0; …)` init — C-safety by loop-extent ownership
  isForOf: boolean;     // for-of / for-in binding — hoisted cell, per-iteration demote
  isDestruct: boolean;  // #473: `var { x } = p` / `var [a] = xs` pattern binding
  patternIndex: number; // which pattern element the binding is (destruct only)
  owner: object | null; // the loop node that owns the extent
}

interface HoistUse {
  path: object[];       // block chain at the use site
  owners: object[];     // enclosing loop nodes (For/ForOf/ForIn), for loop-extent containment
  line: number;
  col: number;
}

// Scalar C types a zero-init pre-declaration can soundly own. Everything
// else (String, Array_*, classes, pointers, enums) is owned storage or a
// struct — a bare `static T x;` cell cannot stand in for it. The one
// pointer that hoists is `void *` (#473): it is the cell a `var x = null`
// declaration owns on the plain path (`void *x = NULL`), and a zero-init
// `void *x = 0;` is a bare null pointer — no owned storage involved.
const HOIST_SCALARS = new Set(['float', 'double', 'bool', 'usize', 'size_t', 'uintptr_t', 'intptr_t', 'char']);
const HOIST_INT_RE = /^(u?int(8|16|32|64)_t|d(8|16|32|64)(_t)?)$/;
const isHoistableScalar = (ct: string): boolean => HOIST_SCALARS.has(ct) || HOIST_INT_RE.test(ct) || ct === 'void *';

// Numeric C cells: the set 'number' (TS number) is compatible with. bool and
// char are scalar but not numeric; void * / String are not numeric either.
const isNumericCell = (ct: string): boolean =>
  HOIST_INT_RE.test(ct) || ['float', 'double', 'usize', 'size_t', 'uintptr_t', 'intptr_t'].includes(ct);

// C-visibility of a declaration at `path` (a prefix chain of Block/Switch
// nodes) for a use at `full` — C blocks nest strictly, so the declaring
// chain must be a prefix of the use chain. A Switch node counts as one
// scope element: its cases share the C switch scope (sequential fallthrough
// visibility), and a decl in one case is visible to later cases.
const isPathPrefix = (pre: object[], full: object[]): boolean => {
  if (pre.length > full.length) return false;
  for (let i = 0; i < pre.length; i++) if (pre[i] !== full[i]) return false;
  return true;
};

// Names referenced inside a nested function boundary (function/class/arrow/
// spawn-body). The boundary is deferred: its uses must NOT count as uses of
// the enclosing scan scope, and a tripped name that is also captured is E430
// (the capture would observe the zero-init, not the source value).
// Shadow-aware: bindings declared inside the boundary (its own vars, params,
// loop bindings) resolve to the inner binding, not to the outer name.
function collectCaptured(root: object): Set<string> {
  const names = new Set<string>();   // Ident-shaped nodes inside the boundary
  const shadow = new Set<string>();  // bindings declared inside the boundary
  const visit = (v: unknown): void => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) { for (const it of v) visit(it); return; }
    const n = v as { kind?: string; name?: unknown };
    if (n.kind === 'Ident' && typeof n.name === 'string') { names.add(n.name); return; }
    if (n.kind === 'VarDecl' && typeof n.name === 'string') shadow.add(n.name);
    else if (n.kind === 'VarDecls') {
      for (const d of (v as { decls?: { name?: unknown }[] }).decls ?? []) {
        if (d && typeof d.name === 'string') shadow.add(d.name);
      }
    } else if (n.kind === 'ForOf' || n.kind === 'ForIn') {
      const b = (v as unknown as { binding?: { kind?: string; name?: unknown } }).binding;
      if (b && b.kind === 'Ident' && typeof b.name === 'string') shadow.add(b.name);
    } else if (n.kind === 'MatchClass' || n.kind === 'MatchObjLit') {
      // #473: match arm patterns bind their fields (ctx.define in
      // _matchPatternBindings) — the binding is arm-local, so a same-named
      // Ident inside the arm resolves to the pattern field, not to the outer
      // name. MatchIdent is a wildcard (binds nothing), MatchOr/Tuple never
      // reach _matchPatternBindings — none of them shadow.
      for (const f of (v as unknown as { fields?: unknown[] }).fields ?? []) {
        if (typeof f === 'string') shadow.add(f);
      }
    }
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (k === 'parent') continue; // parser back-reference — not a child
      visit(val);
    }
  };
  visit(root);
  for (const s of shadow) names.delete(s);
  return names;
}

const isStringish = (ctx: CodeGenContext, e: Expression | null | undefined): boolean => {
  if (!e || typeof e !== 'object') return false;
  if (e.kind === 'Literal') return (e as Literal).litType === 'string';
  if (e.kind === 'TemplateLit') return true;
  if (e.kind === 'Ident') return ctx.lookup((e as Ident).name)?.ctype === 'String';
  if (e.kind === 'Binary') {
    const b = e as Binary;
    return isStringish(ctx, b.left) || isStringish(ctx, b.right);
  }
  return false;
};

// #473: a re-parsed template fragment carries fragment-local line/col —
// stamping every node with the TemplateLit node's position keeps the
// C-safety position check meaningful (fragment positions would compare
// against real source lines and corrupt the before/after decision). The
// fragment AST is fresh (just parsed here) — mutating it is safe.
const stampPos = (n: unknown, line: number, col: number): void => {
  if (!n || typeof n !== 'object') return;
  if (Array.isArray(n)) { for (const it of n) stampPos(it, line, col); return; }
  const o = n as { line?: unknown; col?: unknown };
  o.line = line;
  o.col = col;
  for (const [k, v] of Object.entries(o)) {
    if (k === 'parent') continue; // parser back-reference — not a child
    stampPos(v, line, col);
  }
};

// Cell-type CLASS of a single declaration — the TS-facing type before C
// mapping (#473). 'number' is the soft TS number (any numeric C cell is a
// valid realization); 'null'/'bigint' map to the exact cells the plain
// (non-hoisted) path emits so the hoisted cell never disagrees with the
// demoted assignment: null → void *, bigint → int64_t. Everything else is
// the concrete C cell (String, bool, char, int32_t, …).
function declCellClass(ctx: CodeGenContext, name: string, d: HoistDecl): string {
  // #473 for-of/for-in binding: the cell follows the iterable's element
  // type — the same no-pull derivation the loop emitters use, so the
  // hoisted cell never disagrees with the demoted per-iteration assignment.
  // A string element forces the String cell (non-scalar → E430 below):
  // the generic emitter's int32_t default would silently reinterpret a
  // String cell as an integer.
  if (d.isForOf) {
    const f = d.node as unknown as {
      binding?: { kind?: string; typeAnn?: TypeAnn | null };
      iterable?: { kind?: string; name?: string; elems?: ({ expr?: Expression } | null)[] | null };
    };
    if (f.binding?.kind === 'Ident' && f.binding.typeAnn) return ctx.resolveType(f.binding.typeAnn);
    const it = f.iterable;
    if (it?.kind === 'Ident') {
      const iterSym = it.name ? ctx.lookup(it.name) : null;
      if (iterSym?.arrElemCType) return iterSym.arrElemCType;
      if (iterSym?.ctype?.startsWith('Array_')) return ctx._arrIdentToCType(iterSym.ctype.slice(6));
      if (iterSym?._isSet) return iterSym._setElemCType ?? 'int32_t'; // matches the set emitter's _eC
      const _icls = iterSym?.ctype ? ctx.classes.get(iterSym.ctype) : null;
      if (_icls?._iterableElemType) return _icls._iterableElemType; // Iterable<T> protocol
      if (iterSym?.ctype === 'String') return 'char';
    } else if (it?.kind === 'ArrayLit') {
      // literal iterable: any string element forces the String cell —
      // conservative, a mixed literal is a TS (number|string)[] anyway.
      if ((it.elems ?? []).some((el) => (el?.expr as Literal | undefined)?.litType === 'string')) return 'String';
      return 'int32_t'; // numeric literal iterable — the generic emitter default
    }
    return 'int32_t'; // unknown iterable — the generic emitter default
  }
  // #473 item 4: a destructured pattern binding. The cell mirrors the exact
  // branch the destruct emitter will take (stmt/destruct.ts), no-pull — the
  // hoisted cell must never disagree with the demoted assignment:
  //   obj, annotated   → move-copy of the annotated class field;
  //   obj, un-annotated known class → pointer borrow ('T *' — never hoists);
  //   arr tuple/Array_ → element ctype (a copy), rest → the tail container;
  // everything the scan cannot see (ObjLit/call sources, locals not yet in
  // the symbol table at scan time) is 'unknown' — E430 asks for an
  // annotation instead of guessing.
  if (d.isDestruct) {
    const dn = d.node as unknown as VarDestructObj | VarDestructArr;
    const initName = dn.init?.kind === 'Ident' ? (dn.init as Ident).name : null;
    if (dn.kind === 'VarDestructObj') {
      const props = dn.pattern as unknown as { name?: string }[] | null;
      const fname = props?.[d.patternIndex]?.name;
      if (!fname || !initName) return 'unknown';
      const fieldCTypeOf = (fields: unknown): string => {
        const fld = (fields as ({ name?: string; typeAnn?: TypeAnn | null } | string)[] | null)?.find(
          (f) => (typeof f === 'string' ? f : (f.name ?? f)) === fname);
        return fld && typeof fld !== 'string' && fld.typeAnn ? ctx.resolveType(fld.typeAnn) : 'int32_t';
      };
      if (dn.typeAnn) {
        const rt = ctx.resolveType(dn.typeAnn);
        const cls = typeof rt === 'string' ? ctx.classes.get(rt) : null;
        return cls?.fields ? fieldCTypeOf(cls.fields) : 'unknown';
      }
      const sym = ctx.lookup(initName);
      const sc = sym?.ctype ? ctx.classes.get(sym.ctype) : null;
      if (sc?.fields) return `${fieldCTypeOf(sc.fields)} *`; // borrow branch — pointer cell never hoists
      return 'unknown';
    }
    const elems = dn.pattern as unknown as ({ rest?: boolean } | null)[] | null;
    const el = elems?.[d.patternIndex];
    if (!el) return 'unknown';
    if (el.rest) {
      // Rest binds the whole tail — an Array_/tuple struct, non-scalar.
      if (dn.typeAnn) {
        const rt = ctx.resolveType(dn.typeAnn);
        if (typeof rt === 'string' && rt) return rt;
      }
      const sym = initName ? ctx.lookup(initName) : null;
      return sym?.ctype ?? 'unknown';
    }
    if (dn.typeAnn) {
      const rt = ctx.resolveType(dn.typeAnn);
      if (typeof rt === 'string') {
        if (rt.startsWith('Array_')) return ctx._arrIdentToCType(rt.slice(6));
        const td = ctx.classes.get(rt);
        if (td?.isTuple) {
          const fld = td.fields?.[d.patternIndex];
          return (fld?.ctype ?? 'int32_t').replace(' *', '');
        }
      }
      return 'unknown';
    }
    if (initName) {
      const sym = ctx.lookup(initName);
      if (sym?.ctype) {
        const tc = ctx.classes.get(sym.ctype);
        if (tc?.isTuple) {
          const fld = tc.fields?.[d.patternIndex];
          return (fld?.ctype ?? 'int32_t').replace(' *', '');
        }
        if (sym.ctype.startsWith('Array_')) {
          return sym.arrElemCType ?? ctx._arrIdentToCType(sym.ctype.slice(6));
        }
      }
    }
    return 'unknown';
  }
  const t = (d.node as VarDecl).typeAnn;
  if (t) return ctx.resolveType(t);
  const init = (d.node as VarDecl).init;
  if (!init || typeof init !== 'object') return 'number';
  switch (init.kind) {
    case 'Literal': {
      const lt = (init as Literal).litType;
      if (lt === 'string') return 'String';
      if (lt === 'bool') return 'bool';
      if (lt === 'char') return 'char';
      if (lt === 'null') return 'void *';
      if (lt === 'bigint') return 'int64_t';
      return 'number'; // numeric literal — TS number
    }
    case 'TemplateLit':
      return 'String';
    case 'Binary': {
      // string + anything is a String in TS — report it as such instead of
      // letting a string-concat temp land on a `double` cell (C error).
      const b = init as Binary;
      if (b.op === '+' && (isStringish(ctx, b.left) || isStringish(ctx, b.right))) return 'String';
      return 'number'; // numeric binary — TS number
    }
    case 'Ident': {
      const nm = (init as Ident).name;
      if (nm === name) return 'number'; // self-init reads the zero value — numeric default
      const sym = ctx.lookup(nm);
      if (sym?.ctype) return sym.ctype;
      return 'number'; // not defined yet (later global) — numeric default
    }
    case 'Call': {
      // _inferNoPull replica: never ctx.inferType — it would pull pending
      // fn bodies and reorder C emission (top-level/dispatch.ts convention).
      const c = init as Call;
      if (c.callee?.kind === 'Ident') {
        const sym0 = ctx.lookup(c.callee.name);
        if (sym0?.ctype && sym0.ctype !== 'void') return sym0.ctype;
        const pend = ctx._pendingFuncs?.get(c.callee.name);
        const fd = (pend ?? []).find((dd: Stmt) => {
          const k = dd?.kind === 'Export'
            ? ((dd as { decl?: { kind?: string } }).decl?.kind)
            : dd?.kind;
          return k === 'FuncDecl' || k === 'FuncOverload';
        }) as { returnType?: TypeAnn | null } | undefined;
        if (fd?.returnType) return ctx.resolveType(fd.returnType);
      }
      return 'number'; // unknown callee — TS number
    }
    default:
      return 'number'; // Member/New/array/… — not inferrable without side effects
  }
}

// C type of the hoisted cell: the first declaration with a concrete cell
// class owns the cell; soft 'number' declarations keep scanning (a later
// annotated declaration provides the cell, matching the annotation-first
// order). All-soft → the default number C type. 'unknown' (a destructured
// cell the scan cannot see) never owns the cell; all-'unknown' reports as
// '' so the caller can E430 asking for an annotation.
function resolveHoistCtype(ctx: CodeGenContext, name: string, dlist: HoistDecl[]): string {
  let sawNumber = false;
  for (const d of dlist) {
    const cls = declCellClass(ctx, name, d);
    if (cls === 'unknown') continue;
    if (cls === 'number') { sawNumber = true; continue; }
    if (cls === 'String') return 'String'; // non-scalar → E430 below
    if (cls === 'void *') return 'void *';
    return cls;
  }
  if (sawNumber) return ctx.resolveType(ctx._defaultNumber || 'f64');
  return ''; // only unresolvable destruct cells — E430 below
}

/**
 * Scan a function body (or the module top-level stmt list) for `var`
 * declarations that need TS hoisting, and return name → scalar C type for
 * each hoistable one. Names that need hoisting but can't have it (non-scalar
 * for-of cells, captures, volatile, owned storage) throw E430 through
 * ctx.errorCode. Names that don't need hoisting are omitted — they keep
 * today's emission exactly.
 */
export function scanVarHoist(ctx: CodeGenContext, stmts: Stmt[]): Map<string, string> {
  const decls = new Map<string, HoistDecl[]>();
  const uses = new Map<string, HoistUse[]>();
  const captured = new Set<string>();
  // #473: match arm pattern bindings shadow the outer name inside the arm
  // (MatchClass/MatchObjLit fields — exactly what _matchPatternBindings
  // ctx.define's). A stack, because arm bodies nest further matches.
  const matchShadow: string[][] = [];
  const isShadowed = (name: string): boolean => matchShadow.some((s) => s.includes(name));
  const order: string[] = [];

  const addDecl = (name: string, d: HoistDecl): void => {
    if (!name || name === '*') return;
    let list = decls.get(name);
    if (!list) { list = []; decls.set(name, list); order.push(name); }
    list.push(d);
  };
  const addUse = (name: string, u: HoistUse): void => {
    if (!name) return;
    let list = uses.get(name);
    if (!list) { list = []; uses.set(name, list); }
    list.push(u);
  };

  const isStaticDecorated = (v: { decorators?: { name?: string }[] | null }): boolean =>
    (v.decorators ?? []).some((d) => d?.name === 'static');

  const handleSpawn = (sp: Spawn, path: object[], owners: object[]): void => {
    // #403 call form evaluates the args now — plain uses.
    if (sp.call) walkExpr(sp.call, path, owners);
    // body form is a deferred task — a nested-function boundary.
    if (sp.body) for (const n of collectCaptured(sp.body)) captured.add(n);
  };

  const walkMatch = (m: Match, path: object[], owners: object[]): void => {
    // Match evaluates inline (not deferred): discriminant, guards and bodies
    // are ordinary uses. Patterns are bindings — MatchIdent/MatchLit names
    // are strings, not Ident nodes, so they never register as uses.
    // #473: arm pattern fields (MatchClass/MatchObjLit) shadow the outer
    // name inside the arm, for uses and for arrow captures alike.
    walkExpr(m.discriminant, path, owners);
    for (const c of m.cases ?? []) {
      const pat = c?.pattern as unknown as { kind?: string; fields?: unknown[] } | null | undefined;
      const armShadow = pat && (pat.kind === 'MatchClass' || pat.kind === 'MatchObjLit')
        ? (pat.fields ?? []).filter((f): f is string => typeof f === 'string')
        : [];
      matchShadow.push(armShadow);
      walkExpr(c?.guard, path, owners);
      const body = c?.body as unknown as { kind?: string; body?: Stmt[] } | null | undefined;
      if (body?.kind === 'Block') walkStmts(body.body ?? [], [...path, body as unknown as Block], owners);
      else walkExpr(c?.body, path, owners);
      matchShadow.pop();
    }
  };

  const walkExpr = (e: Expression | null | undefined, path: object[], owners: object[]): void => {
    if (!e || typeof e !== 'object') return;
    switch (e.kind) {
      case 'Ident':
        // #473: inside a match arm, a pattern field shadows the outer name —
        // the arm-local read is not a use of the hoisted cell.
        if (isShadowed((e as Ident).name)) return;
        addUse((e as Ident).name, { path: [...path], owners: [...owners], line: e.line ?? 0, col: e.col ?? 0 });
        return;
      case 'Member': case 'OptChain':
        walkExpr((e as unknown as Member).object, path, owners);
        return;
      case 'Call': {
        const c = e as Call;
        walkExpr(c.callee, path, owners);
        for (const a of c.args ?? []) walkExpr(a?.expr, path, owners);
        return;
      }
      case 'New': {
        const ne = e as New;
        if (ne.callee) walkExpr(ne.callee, path, owners);
        for (const a of ne.args ?? []) walkExpr(a?.expr, path, owners);
        return;
      }
      case 'Index': {
        const ie = e as Index;
        walkExpr(ie.object, path, owners);
        walkExpr(ie.index, path, owners);
        return;
      }
      case 'RangeIndex': {
        const re = e as RangeIndex;
        walkExpr(re.object, path, owners);
        walkExpr(re.start, path, owners);
        walkExpr(re.end, path, owners);
        return;
      }
      case 'Binary': {
        const b = e as Binary;
        walkExpr(b.left, path, owners);
        walkExpr(b.right, path, owners);
        return;
      }
      case 'Unary':
        walkExpr((e as { expr: Expression }).expr, path, owners);
        return;
      case 'Ternary': {
        const t = e as Ternary;
        walkExpr(t.cond, path, owners);
        walkExpr(t.yes, path, owners);
        walkExpr(t.no, path, owners);
        return;
      }
      case 'Assign': {
        // The LHS is still a use for trip purposes: `x = 7` before `var x = 5`
        // writes the hoisted cell (TS semantics), so it must trip the scan.
        const a = e as Assign;
        walkExpr(a.left, path, owners);
        walkExpr(a.right, path, owners);
        return;
      }
      case 'Cast':
        walkExpr((e as Cast).expr, path, owners);
        return;
      case 'ArrayLit':
        for (const el of (e as ArrayLit).elems ?? []) walkExpr(el?.expr, path, owners);
        return;
      case 'ObjLit':
        for (const p of (e as ObjLit).props ?? []) {
          if (p?.computed && p.key && typeof p.key === 'object') walkExpr(p.key as Expression, path, owners);
          walkExpr(p?.value ?? p?.expr, path, owners);
        }
        return;
      case 'NonNull': case 'Propagate': case 'Typeof': case 'Await': case 'Drop':
        walkExpr((e as { expr: Expression }).expr, path, owners);
        return;
      case 'Yield':
        walkExpr((e as Yield).value, path, owners);
        return;
      case 'Match':
        walkMatch(e as Match, path, owners);
        return;
      case 'Spawn':
        handleSpawn(e as unknown as Spawn, path, owners);
        return;
      case 'Arrow': case 'FuncExpr':
        // #473: a capture of a name shadowed by an enclosing match arm
        // pattern field refers to the arm-local binding, not to the outer
        // hoisted cell — such a name must not trip the capture gate.
        for (const n of collectCaptured(e as unknown as object)) {
          if (!isShadowed(n)) captured.add(n);
        }
        return;
      case 'TemplateLit': {
        // #473: interpolations are stored as source strings, not AST —
        // re-parse each one the same way _templateToC does and walk the
        // fragment, so `const s = `v=${x}`; var x = 5;` trips the scan
        // (before, the bare `x` reached C ahead of its declaration).
        // Fragment-local positions would corrupt the C-safety check — the
        // fragment nodes are stamped with the TemplateLit position first.
        // A parse failure falls back to the conservative no-use path.
        const tl = e as TemplateLit;
        const posLine = e.line ?? 0;
        const posCol = e.col ?? 0;
        for (const p of (tl as unknown as { parts?: { kind?: string; src?: string }[] }).parts ?? []) {
          if (p?.kind !== 'expr' || !p.src) continue;
          let frag: Expression | null = null;
          try {
            const toks = ctx._lex(p.src, ctx.filename);
            const { ast } = ctx._parse(toks);
            frag = ((ast.body[0] as unknown as { expr?: Expression })?.expr ?? ast.body[0]) as Expression;
          } catch { frag = null; }
          if (frag) {
            stampPos(frag, posLine, posCol);
            walkExpr(frag, path, owners);
          }
        }
        return;
      }
      case 'Literal': case 'RawC':
        return;
      default:
        return; // unknown kinds record no uses — never a false trip
    }
  };

  const walkStmtOrBlock = (body: Stmt | null | undefined, path: object[], owners: object[]): void => {
    if (!body || typeof body !== 'object') return;
    if (body.kind === 'Block') { walkStmts((body as Block).body, [...path, body], owners); return; }
    walkStmt(body, path, owners);
  };

  const walkStmt = (raw: Stmt | null | undefined, path: object[], owners: object[]): void => {
    if (!raw || typeof raw !== 'object') return;
    const s = (raw.kind === 'Export' ? (raw as { decl?: Stmt }).decl : raw) as Stmt | null | undefined;
    if (!s || typeof s !== 'object') return;
    switch (s.kind) {
      case 'VarDecl': {
        const v = s as VarDecl;
        // @static vars take their own promote path — invisible here.
        if (isStaticDecorated(v as unknown as { decorators?: { name?: string }[] })) return;
        if (v.varKind === 'var') {
          addDecl(v.name, { node: v, path, isFor: false, isForOf: false, isDestruct: false, patternIndex: -1, owner: null });
        }
        // let/const inits still read other names — walk for uses.
        walkExpr(v.init, path, owners);
        return;
      }
      case 'VarDecls': {
        const vs = s as VarDecls;
        if (isStaticDecorated(vs as unknown as { decorators?: { name?: string }[] })) return;
        for (const d of vs.decls ?? []) walkStmt(d, path, owners);
        return;
      }
      case 'For': {
        const f = s as For;
        const inFor: object[] = [...owners, f];
        const init = f.init as Stmt | null | undefined;
        if (init && typeof init === 'object') {
          if (init.kind === 'VarDecl') {
            const iv = init as VarDecl;
            if (iv.varKind === 'var' && !isStaticDecorated(iv as unknown as { decorators?: { name?: string }[] })) {
              addDecl(iv.name, { node: iv, path, isFor: true, isForOf: false, isDestruct: false, patternIndex: -1, owner: f });
            }
            walkExpr(iv.init, path, inFor);
          } else if (init.kind === 'VarDecls') {
            for (const d of (init as VarDecls).decls ?? []) {
              if (d && typeof d === 'object' && d.kind === 'VarDecl') {
                const dv = d as VarDecl;
                if (dv.varKind === 'var' && !isStaticDecorated(dv as unknown as { decorators?: { name?: string }[] })) {
                  addDecl(dv.name, { node: dv, path, isFor: true, isForOf: false, isDestruct: false, patternIndex: -1, owner: f });
                }
                walkExpr(dv.init, path, inFor);
              }
            }
          } else {
            walkStmt(init, path, inFor);
          }
        }
        walkExpr(f.test, path, inFor);
        walkExpr(f.update, path, inFor);
        walkStmtOrBlock(f.body, path, inFor);
        return;
      }
      case 'ForOf': case 'ForIn': {
        const f = s as unknown as ForOf;
        const inFor: object[] = [...owners, f];
        // Ident bindings only: patterns are ignored (semantics keeps them
        // loop-scoped — a use after the loop is E122, a stage boundary).
        const b = f.binding as { kind?: string; name?: string } | null | undefined;
        if (f.varKind === 'var' && b?.kind === 'Ident' && b.name) {
          addDecl(b.name, { node: f as unknown as VarDecl, path, isFor: false, isForOf: true, isDestruct: false, patternIndex: -1, owner: f });
        }
        walkExpr(f.iterable, path, owners);
        walkStmtOrBlock(f.body, path, inFor);
        return;
      }
      case 'If': {
        const i = s as If;
        walkExpr(i.test, path, owners);
        walkStmtOrBlock(i.consequent, path, owners);
        walkStmtOrBlock(i.alternate, path, owners);
        return;
      }
      case 'While':
        walkExpr((s as While).test, path, owners);
        walkStmtOrBlock((s as While).body, path, owners);
        return;
      case 'DoWhile':
        walkExpr((s as DoWhile).test, path, owners);
        walkStmtOrBlock((s as DoWhile).body, path, owners);
        return;
      case 'Labeled':
        walkStmtOrBlock((s as Labeled).body, path, owners);
        return;
      case 'Switch': {
        const sw = s as Switch;
        const swPath: object[] = [...path, sw];
        // The discriminant runs before any case body — keep it on the outer
        // path so a decl inside a case is not C-visible to it.
        walkExpr(sw.discriminant, path, owners);
        for (const c of sw.cases ?? []) {
          walkExpr(c?.test, swPath, owners);
          walkStmts(c?.body ?? [], swPath, owners);
        }
        return;
      }
      case 'TryCatch': {
        const t = s as TryCatch;
        if (t.body) walkStmts(t.body.body ?? [], [...path, t.body], owners);
        for (const c of t.catches ?? []) {
          if (c?.body) walkStmts(c.body.body ?? [], [...path, c.body], owners);
        }
        if (t.finally) walkStmts(t.finally.body ?? [], [...path, t.finally], owners);
        return;
      }
      case 'Block':
        walkStmts((s as Block).body ?? [], [...path, s], owners);
        return;
      case 'Unsafe':
        walkStmts((s as Unsafe).body?.body ?? [], [...path, (s as Unsafe).body], owners);
        return;
      case 'Spawn':
        handleSpawn(s as Spawn, path, owners);
        return;
      case 'Match':
        walkMatch(s as unknown as Match, path, owners);
        return;
      case 'FuncDecl': case 'FuncOverload': case 'ExtensionFunc': case 'ClassDecl':
        // Deferred boundaries — their inner names are captures, not uses.
        for (const n of collectCaptured(s as unknown as object)) captured.add(n);
        return;
      case 'VarDestructObj': case 'VarDestructArr': {
        // #473 item 4: `var { x } = p` / `var [a] = xs` binds each pattern
        // name as a fn-scoped var — register them so a use before the
        // destructuring trips the scan. The cell class mirrors the destruct
        // emitter's branch choice (declCellClass); branches the scan cannot
        // see without a pull-risky inferType resolve to 'unknown' and report
        // E430 asking for an annotation on trip.
        const d = s as VarDestructObj | VarDestructArr;
        if (d.varKind === 'var') {
          if (d.kind === 'VarDestructObj') {
            const props = d.pattern as unknown as { alias?: string }[] | null;
            (props ?? []).forEach((pr, i) => {
              if (pr && typeof pr.alias === 'string') {
                addDecl(pr.alias, { node: d as unknown as VarDecl, path, isFor: false, isForOf: false, isDestruct: true, patternIndex: i, owner: null });
              }
            });
          } else {
            const elems = d.pattern as unknown as ({ name?: string } | null)[] | null;
            (elems ?? []).forEach((el, i) => {
              if (el && typeof el.name === 'string') {
                addDecl(el.name, { node: d as unknown as VarDecl, path, isFor: false, isForOf: false, isDestruct: true, patternIndex: i, owner: null });
              }
            });
          }
        }
        // Pattern names are bindings (strings, not Idents); the init reads
        // outer names — walk it.
        walkExpr(d.init, path, owners);
        return;
      }
      case 'Return':
        walkExpr((s as Return).value, path, owners);
        return;
      case 'Throw':
        walkExpr((s as Throw).value, path, owners);
        return;
      case 'ExprStmt':
        walkExpr((s as ExprStmt).expr, path, owners);
        return;
      default:
        return; // Import/Enum/Native/… — no value uses of scan interest
    }
  };

  const walkStmts = (list: Stmt[] | null | undefined, path: object[], owners: object[]): void => {
    for (const raw of list ?? []) walkStmt(raw, path, owners);
  };

  walkStmts(stmts, [], []);

  const result = new Map<string, string>();
  for (const name of order) {
    const dlist = decls.get(name)!;
    const stmtOrFor = dlist.filter((d) => !d.isForOf);
    const hasForOf = dlist.some((d) => d.isForOf);
    const ulist = uses.get(name) ?? [];

    // #473 TS2403 parity: redeclarations of one `var` must agree on the C
    // cell type — the first declaration owns the cell, so a later
    // declaration with a different cell would silently reinterpret every
    // value written after it (i32 vs f64 truncates, number vs String breaks
    // the cell). for-of/for-in bindings are exempt: their type follows the
    // iterable (`var x = 1.5; for (var x of [1, 2])` is number vs number,
    // legal TS — a false E431 there). The soft 'number' class is compatible
    // with any numeric cell and can adopt a concrete one; every other
    // mismatch reports E431 on the offending declaration. This check runs
    // before the trip gate — TS2403 does not depend on hoisting being needed.
    // #473 item 4: destructured bindings are exempt — TS2403 compares the
    // TS field types, but the scan's cell class for an un-annotated class
    // destructuring is the borrow pointer (an emission detail, not the TS
    // type); comparing it against a plain declaration would false-E431 on
    // legal TS. Documented as a boundary in the spec.
    if (stmtOrFor.length >= 2) {
      let eff: string | null = null; // effective cell class so far
      for (const d of stmtOrFor) {
        if (d.isDestruct) continue;
        const cls = declCellClass(ctx, name, d);
        if (eff === null) { eff = cls; continue; }
        if (cls === eff) continue;
        if (cls === 'number' && isNumericCell(eff)) continue;
        if (eff === 'number' && isNumericCell(cls)) { eff = cls; continue; }
        ctx.errorCode('E431', d.node, { detail:
          `'var' '${name}' is redeclared with a different type ('${eff}' vs '${cls}') — ` +
          `subsequent declarations must have the same type; the first declaration owns the C cell` });
        break;
      }
    }

    // C-safety of a use: a stmt decl whose block chain is a prefix of the
    // use's chain and precedes it in position (C blocks nest strictly), a
    // for-init decl whose loop extent contains the use, or a for-of/for-in
    // binding whose loop extent contains the use (#473: the loop emitter
    // declares the cell in the for header — the pre-#471 shape — so an
    // in-loop use was a false E430; only uses OUTSIDE the extent trip).
    const cSafe = (u: HoistUse): boolean =>
      stmtOrFor.some((d) => !d.isFor && isPathPrefix(d.path, u.path) &&
        ((d.node.line ?? 0) < u.line || ((d.node.line ?? 0) === u.line && (d.node.col ?? 0) <= u.col))) ||
      stmtOrFor.some((d) => d.isFor && d.owner != null && u.owners.includes(d.owner)) ||
      dlist.some((d) => d.isForOf && d.owner != null && u.owners.includes(d.owner));

    // for-of bindings re-emit per iteration — they never count toward the
    // redeclare trip (two consecutive loops over the same name are fine C).
    // A for-of binding coexisting with a stmt declaration DOES trip: the
    // loop emitter would redeclare the C cell the stmt path owns — hoist
    // the cell, the loop assigns into it (#473 demote idiom).
    const tripped = ulist.some((u) => !cSafe(u)) || stmtOrFor.length >= 2
      || (hasForOf && stmtOrFor.length >= 1);
    if (!tripped) continue;

    if (captured.has(name)) {
      ctx.errorCode('E430', dlist[0].node, { detail:
        `'var' '${name}' is captured by a nested function and also needs hoisting — ` +
        `the capture would observe the zero-init, not the source value; ` +
        `declare it before the nested function` });
    }

    const ctype = resolveHoistCtype(ctx, name, dlist);
    // #473 item 4: every cell the scan can see is an unresolvable
    // destructuring (ObjLit/call source, or a local the symbol table does
    // not carry at scan time) — hoisting is still needed, so report E430
    // asking for an annotation instead of a misleading E122 at the use.
    if (ctype === '') {
      ctx.errorCode('E430', dlist[0].node, { detail:
        `'var' '${name}' is destructured without a statically known type and needs hoisting — ` +
        `annotate the destructuring (e.g. 'var { x }: Pt = pt') so the scan sees the cell type` });
    }
    // #473 item 4: un-annotated class destructuring borrows (the emitter's
    // branch for a known class without an annotation) — pointer cells never
    // hoist; the annotation switches to the move-copy branch.
    if (ctype.endsWith(' *') && ctype !== 'void *' && dlist.some((d) => d.isDestruct)) {
      ctx.errorCode('E430', dlist[0].node, { detail:
        `'var' '${name}' is destructured without an annotation and borrows '${ctype}' — ` +
        `pointer cells never hoist; annotate the destructuring (e.g. 'var { x }: Pt = p') to move-copy the field` });
    }
    if (ctype.startsWith('volatile ')) {
      ctx.errorCode('E430', dlist[0].node, { detail:
        `'var' '${name}' resolves to a volatile register and needs hoisting — ` +
        `a zero-init pre-declaration would write the register; use it in source order` });
    }
    if (!isHoistableScalar(ctype)) {
      ctx.errorCode('E430', dlist[0].node, { detail:
        `'var' '${name}' needs hoisting but resolves to '${ctype}' — only scalar ` +
        `types hoist today (String, arrays, classes and owned pointers need owned ` +
        `storage; a bare 'void *' null cell is the one pointer that hoists)` });
    }
    result.set(name, ctype);
  }
  return result;
}
