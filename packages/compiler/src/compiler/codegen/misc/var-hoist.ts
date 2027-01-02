import type { CodeGenContext } from '../../codegen.js';
import type {
  Stmt, Expression, VarDecl, VarDecls, Block, If, For, ForOf, ForIn, While, DoWhile,
  Switch, TryCatch, Labeled, Unsafe, Spawn, ClassDecl, Match, Return, Throw, ExprStmt,
  VarDestructObj, VarDestructArr, Ident, Member, Call, New, Index, RangeIndex, Binary,
  Ternary, Assign, Cast, ArrayLit, ObjLit, Typeof, Yield, Arrow, FuncExpr, Literal, TypeAnn,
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
  node: VarDecl;        // source declaration (position/annotation/init); for-of stores the loop node
  path: object[];       // Block/Switch node chain from the fn/module top (node identity)
  isFor: boolean;       // classic `for (var i = 0; …)` init — C-safety by loop-extent ownership
  isForOf: boolean;     // for-of / for-in binding — never hoistable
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
// struct — a bare `static T x;` cell cannot stand in for it.
const HOIST_SCALARS = new Set(['float', 'double', 'bool', 'usize', 'size_t', 'uintptr_t', 'intptr_t', 'char']);
const HOIST_INT_RE = /^(u?int(8|16|32|64)_t|d(8|16|32|64)(_t)?)$/;
const isHoistableScalar = (ct: string): boolean => HOIST_SCALARS.has(ct) || HOIST_INT_RE.test(ct);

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

// C type of the hoisted cell. Annotation first; otherwise a no-pull inference
// from the first initializer; `double` (TS number) as the last resort.
function resolveHoistCtype(ctx: CodeGenContext, name: string, dlist: HoistDecl[]): string {
  for (const d of dlist) {
    const t = (d.node as VarDecl).typeAnn;
    if (t) return ctx.resolveType(t);
  }
  const isStringish = (e: Expression | null | undefined): boolean => {
    if (!e || typeof e !== 'object') return false;
    if (e.kind === 'Literal') return (e as Literal).litType === 'string';
    if (e.kind === 'TemplateLit') return true;
    if (e.kind === 'Ident') return ctx.lookup((e as Ident).name)?.ctype === 'String';
    if (e.kind === 'Binary') {
      const b = e as Binary;
      return isStringish(b.left) || isStringish(b.right);
    }
    return false;
  };
  for (const d of dlist) {
    const init = (d.node as VarDecl).init;
    if (!init || typeof init !== 'object') continue;
    switch (init.kind) {
      case 'Literal': {
        const lt = (init as Literal).litType;
        if (lt === 'number') return ctx.resolveType(ctx._defaultNumber || 'f64');
        if (lt === 'bool') return 'bool';
        if (lt === 'char') return 'char';
        if (lt === 'string') return 'String'; // non-scalar → E430 below
        continue; // null/bigint — fall through to the numeric default
      }
      case 'TemplateLit':
        return 'String'; // non-scalar → E430 below
      case 'Binary': {
        const b = init as Binary;
        // string + anything is a String in TS — report it as such instead of
        // letting a string-concat temp land on a `double` cell (C error).
        if (b.op === '+' && (isStringish(b.left) || isStringish(b.right))) return 'String';
        continue; // numeric binary — TS number
      }
      case 'Ident': {
        const nm = (init as Ident).name;
        if (nm === name) continue; // self-init reads the zero value — numeric default
        const sym = ctx.lookup(nm);
        if (sym?.ctype) return sym.ctype;
        continue; // not defined yet (later global) — numeric default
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
        return 'double'; // unknown callee — TS number
      }
      default:
        continue; // Member/New/array/… — not inferrable without side effects
    }
  }
  return ctx.resolveType(ctx._defaultNumber || 'f64');
}

/**
 * Scan a function body (or the module top-level stmt list) for `var`
 * declarations that need TS hoisting, and return name → scalar C type for
 * each hoistable one. Names that need hoisting but can't have it (for-of
 * bindings, captures, volatile, owned storage) throw E430 through
 * ctx.errorCode. Names that don't need hoisting are omitted — they keep
 * today's emission exactly.
 */
export function scanVarHoist(ctx: CodeGenContext, stmts: Stmt[]): Map<string, string> {
  const decls = new Map<string, HoistDecl[]>();
  const uses = new Map<string, HoistUse[]>();
  const captured = new Set<string>();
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
    walkExpr(m.discriminant, path, owners);
    for (const c of m.cases ?? []) {
      walkExpr(c?.guard, path, owners);
      const body = c?.body as unknown as { kind?: string; body?: Stmt[] } | null | undefined;
      if (body?.kind === 'Block') walkStmts(body.body ?? [], [...path, body as unknown as Block], owners);
      else walkExpr(c?.body, path, owners);
    }
  };

  const walkExpr = (e: Expression | null | undefined, path: object[], owners: object[]): void => {
    if (!e || typeof e !== 'object') return;
    switch (e.kind) {
      case 'Ident':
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
        for (const n of collectCaptured(e as unknown as object)) captured.add(n);
        return;
      // TemplateLit interpolations are stored as source strings, not AST —
      // re-parsing them here is follow-up work; a missed use only keeps a
      // name on today's non-hoisted path (safe direction).
      case 'TemplateLit': case 'Literal': case 'RawC':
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
          addDecl(v.name, { node: v, path, isFor: false, isForOf: false, owner: null });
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
              addDecl(iv.name, { node: iv, path, isFor: true, isForOf: false, owner: f });
            }
            walkExpr(iv.init, path, inFor);
          } else if (init.kind === 'VarDecls') {
            for (const d of (init as VarDecls).decls ?? []) {
              if (d && typeof d === 'object' && d.kind === 'VarDecl') {
                const dv = d as VarDecl;
                if (dv.varKind === 'var' && !isStaticDecorated(dv as unknown as { decorators?: { name?: string }[] })) {
                  addDecl(dv.name, { node: dv, path, isFor: true, isForOf: false, owner: f });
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
          addDecl(b.name, { node: f as unknown as VarDecl, path, isFor: false, isForOf: true, owner: f });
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
      case 'VarDestructObj': case 'VarDestructArr':
        // Pattern names are bindings (strings, not Idents); the init reads
        // outer names — walk it.
        walkExpr((s as VarDestructObj | VarDestructArr).init, path, owners);
        return;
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

    // C-safety of a use: a stmt decl whose block chain is a prefix of the
    // use's chain and precedes it in position (C blocks nest strictly), or a
    // for-init decl whose loop extent contains the use.
    const cSafe = (u: HoistUse): boolean =>
      stmtOrFor.some((d) => !d.isFor && isPathPrefix(d.path, u.path) &&
        ((d.node.line ?? 0) < u.line || ((d.node.line ?? 0) === u.line && (d.node.col ?? 0) <= u.col))) ||
      stmtOrFor.some((d) => d.isFor && d.owner != null && u.owners.includes(d.owner));

    // for-of bindings re-emit per iteration — they never count toward the
    // redeclare trip (two consecutive loops over the same name are fine C).
    const tripped = ulist.some((u) => !cSafe(u)) || stmtOrFor.length >= 2;
    if (!tripped) continue;

    if (hasForOf) {
      ctx.errorCode('E430', dlist[0].node, { detail:
        `'var' '${name}' is bound by a for-of/for-in loop and used outside it — ` +
        `hoisting across loop emitters is not supported yet; declare it before the loop` });
    }
    if (captured.has(name)) {
      ctx.errorCode('E430', dlist[0].node, { detail:
        `'var' '${name}' is captured by a nested function and also needs hoisting — ` +
        `the capture would observe the zero-init, not the source value; ` +
        `declare it before the nested function` });
    }

    const ctype = resolveHoistCtype(ctx, name, dlist);
    if (ctype.startsWith('volatile ')) {
      ctx.errorCode('E430', dlist[0].node, { detail:
        `'var' '${name}' resolves to a volatile register and needs hoisting — ` +
        `a zero-init pre-declaration would write the register; use it in source order` });
    }
    if (!isHoistableScalar(ctype)) {
      ctx.errorCode('E430', dlist[0].node, { detail:
        `'var' '${name}' needs hoisting but resolves to '${ctype}' — only scalar ` +
        `types hoist today (String, arrays, classes and pointers need owned storage)` });
    }
    result.set(name, ctype);
  }
  return result;
}
