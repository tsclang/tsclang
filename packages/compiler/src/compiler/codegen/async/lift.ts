import type {
  Stmt, Expression, Await, Block, VarDecl, Ident, Call, New, Index, RangeIndex,
  Binary, Unary, Ternary, Assign, Cast, ArrayLit, ObjLit, ObjLitProp, NonNull,
  Propagate, Typeof, Drop, TemplateLit, For, ForOf, ForIn, While, DoWhile, If,
  TryCatch, Switch, SwitchCase, Return, Throw, ExprStmt, VarDecls, Unsafe, Spawn,
} from '@tsclang/ast';
// lift.ts

// Hoist awaits nested inside expressions into temp const declarations.
//
// `console.log(await consume("a"))` becomes
//     const _aw_0 = await consume("a");
//     console.log(_aw_0);
// The async emitter only handles awaits in top-level positions (VarDecl init,
// bare ExprStmt, `for await`); anything deeper used to fall through exprToC as
// a plain call — `consume(...)` does not exist in C (only consume_poll).
//
// Copy-on-write: untouched nodes are shared, replaced ones are cloned, so the
// original AST stays valid for another target's codegen pass.

interface LiftState {
  count: number;
  decls: VarDecl[]; // hoisted this statement, in evaluation order
}

function isAwait(e: Expression | null | undefined): e is Await {
  return !!e && (e as unknown as { kind: string }).kind === 'Await';
}

function mkIdent(name: string): Ident {
  return { kind: 'Ident', name } as Ident;
}

// Lift every Await inside `e` (post-order: nested awaits hoist first).
// Returns the (possibly cloned) expression with awaits replaced by idents.
function liftExpr(
  e: Expression | null | undefined,
  l: LiftState,
): { expr: Expression | null | undefined; changed: boolean } {
  if (!e || typeof e !== 'object') return { expr: e, changed: false };
  const node = e as unknown as Record<string, unknown>;
  let changed = false;

  // Recursive child helper: lift and remember whether anything was replaced.
  const child = (c: Expression | null | undefined): Expression | null | undefined => {
    if (!c) return c;
    const r = liftExpr(c, l);
    if (r.changed) changed = true;
    return r.expr;
  };

  let out: Expression | null | undefined = e;
  switch (node.kind) {
    case 'Await': {
      // Lift awaits nested in the awaited expression itself first
      const inner = child((e as Await).expr) as Expression | null;
      const aw: Await = changed ? { ...(e as Await), expr: inner ?? (e as Await).expr } : (e as Await);
      const name = `_aw_${l.count++}`;
      l.decls.push({ kind: 'VarDecl', varKind: 'const', name, init: aw });
      out = mkIdent(name);
      return { expr: out, changed: true };
    }
    case 'Call': {
      const c = e as Call;
      const callee = child(c.callee)!;
      let args = c.args;
      let argsChanged = false;
      if (c.args) {
        args = c.args.map((a) => {
          if (!a?.expr) return a;
          const r = liftExpr(a.expr, l);
          if (r.changed) argsChanged = true;
          return r.changed ? { ...a, expr: r.expr as Expression } : a;
        });
      }
      if (changed || argsChanged) out = { ...c, callee, args } as unknown as Expression;
      break;
    }
    case 'New': {
      const c = e as New;
      let args = c.args;
      let argsChanged = false;
      if (c.args) {
        args = c.args.map((a) => {
          if (!a?.expr) return a;
          const r = liftExpr(a.expr, l);
          if (r.changed) argsChanged = true;
          return r.changed ? { ...a, expr: r.expr as Expression } : a;
        });
      }
      if (argsChanged) out = { ...c, args } as unknown as Expression;
      break;
    }
    case 'Member': {
      const m = node as unknown as { object: Expression };
      const object = child(m.object)!;
      if (changed) out = { ...(node as unknown as object), object } as unknown as Expression;
      break;
    }
    case 'OptChain': {
      const m = node as unknown as { object: Expression };
      const object = child(m.object)!;
      if (changed) out = { ...(node as unknown as object), object } as unknown as Expression;
      break;
    }
    case 'Index': {
      const i = e as Index;
      const object = child(i.object)!;
      const index = child(i.index);
      if (changed) out = { ...i, object, index: index ?? i.index } as unknown as Expression;
      break;
    }
    case 'RangeIndex': {
      const i = e as RangeIndex;
      const object = child(i.object)!;
      const start = child(i.start ?? null);
      const end = child(i.end ?? null);
      if (changed) out = { ...i, object, start: start ?? i.start, end: end ?? i.end } as unknown as Expression;
      break;
    }
    case 'Binary': {
      const b = e as Binary;
      const left = child(b.left)!;
      const right = child(b.right)!;
      if (changed) out = { ...b, left, right } as unknown as Expression;
      break;
    }
    case 'Unary': {
      const u = e as Unary;
      const expr = child(u.expr)!;
      if (changed) out = { ...u, expr } as unknown as Expression;
      break;
    }
    case 'Ternary': {
      const t = e as Ternary;
      const cond = child(t.cond)!;
      const yes = child(t.yes)!;
      const no = child(t.no)!;
      if (changed) out = { ...t, cond, yes, no } as unknown as Expression;
      break;
    }
    case 'Assign': {
      const a = e as Assign;
      const left = child(a.left)!;
      const right = child(a.right)!;
      if (changed) out = { ...a, left, right } as unknown as Expression;
      break;
    }
    case 'Cast': {
      const c = node as unknown as { expr: Expression };
      const expr = child(c.expr)!;
      if (changed) out = { ...(node as unknown as object), expr } as unknown as Expression;
      break;
    }
    case 'ArrayLit': {
      const a = e as ArrayLit;
      let elems = a.elems;
      if (a.elems) {
        elems = a.elems.map((el) => {
          if (!el?.expr) return el;
          const r = liftExpr(el.expr, l);
          if (r.changed) changed = true;
          return r.changed ? { ...el, expr: r.expr as Expression } : el;
        });
      }
      if (changed) out = { ...a, elems } as unknown as Expression;
      break;
    }
    case 'ObjLit': {
      const o = e as ObjLit;
      let props = o.props;
      let propsChanged = false;
      if (o.props) {
        props = o.props.map((p: ObjLitProp) => {
          let pChanged = false;
          let value = p.value;
          if (p.value) {
            const r = liftExpr(p.value, l);
            if (r.changed) { pChanged = true; value = r.expr as Expression; }
          }
          let pexpr = p.expr;
          if (p.expr) {
            const r = liftExpr(p.expr, l);
            if (r.changed) { pChanged = true; pexpr = r.expr as Expression; }
          }
          if (pChanged) propsChanged = true;
          return pChanged ? { ...p, value, expr: pexpr } : p;
        });
      }
      if (changed || propsChanged) out = { ...o, props } as unknown as Expression;
      break;
    }
    case 'NonNull': {
      const n = e as NonNull;
      const expr = child(n.expr)!;
      if (changed) out = { ...n, expr } as unknown as Expression;
      break;
    }
    case 'Propagate': {
      const p = e as Propagate;
      const expr = child(p.expr)!;
      if (changed) out = { ...p, expr } as unknown as Expression;
      break;
    }
    case 'Typeof': {
      const t = node as unknown as { expr: Expression };
      const expr = child(t.expr)!;
      if (changed) out = { ...(node as unknown as object), expr } as unknown as Expression;
      break;
    }
    case 'Drop': {
      const d = node as unknown as { expr: Expression };
      const expr = child(d.expr)!;
      if (changed) out = { ...(node as unknown as object), expr } as unknown as Expression;
      break;
    }
    case 'TemplateLit': {
      // Parts are opaque (unknown[]); scan for objects with an expr field
      const t = e as TemplateLit;
      let parts = t.parts;
      if (Array.isArray(t.parts)) {
        parts = t.parts.map((p: unknown) => {
          if (!p || typeof p !== 'object') return p;
          const po = p as { expr?: Expression };
          if (!po.expr) return p;
          const r = liftExpr(po.expr, l);
          if (r.changed) changed = true;
          return r.changed ? { ...po, expr: r.expr } : p;
        });
      }
      if (changed) out = { ...t, parts } as unknown as Expression;
      break;
    }
    default:
      // Ident / Literal / others: no awaitable children
      break;
  }
  // COW invariant: a cloned node means something below changed (Call/New/
  // ObjLit track child changes in local flags that would otherwise be lost)
  return { expr: out, changed: changed || out !== e };
}

// A statement the async emitter handles by itself (await in a top-level spot)
function isAwaitHost(s: Stmt | null | undefined): boolean {
  if (!s) return false;
  if (s.kind === 'ExprStmt') return isAwait(s.expr);
  if (s.kind === 'VarDecl') return isAwait((s as VarDecl).init);
  if (s.kind === 'ForOf') return !!(s as ForOf).await;
  return false;
}

function liftBlock(b: Block | null | undefined, l: LiftState): Block | null {
  if (!b) return null;
  const r = liftStmts(b.body, l);
  return r.changed ? { ...b, body: r.stmts } : b;
}

// Lift awaits inside one statement; returns the (possibly new) statement.
// Hoisted decls land in l.decls — the caller prepends them.
function liftStmt(s: Stmt | null | undefined, l: LiftState): { stmt: Stmt | null; changed: boolean } {
  if (!s) return { stmt: null, changed: false };
  let changed = false;

  const exprField = (get: () => Expression | null | undefined, set: (v: Expression) => void) => {
    const cur = get();
    if (!cur) return;
    const r = liftExpr(cur, l);
    if (r.changed) { changed = true; set(r.expr as Expression); }
  };

  switch ((s as unknown as { kind: string }).kind) {
    case 'Block': {
      const b = liftBlock(s as Block, l);
      if (b !== s) changed = true;
      return { stmt: b, changed };
    }
    case 'ExprStmt': {
      if (isAwaitHost(s)) return { stmt: s, changed: false };
      const es = s as ExprStmt;
      let expr = es.expr;
      exprField(() => expr, (v) => { expr = v; });
      if (changed) return { stmt: { ...es, expr }, changed };
      return { stmt: s, changed };
    }
    case 'VarDecl':
    case 'Return':
    case 'Throw': {
      const vd = s as unknown as { init?: Expression | null; value?: Expression | null };
      if (s.kind === 'VarDecl' && isAwait(vd.init)) return { stmt: s, changed: false };
      let init = vd.init;
      let value = vd.value;
      exprField(() => init, (v) => { init = v; });
      exprField(() => value, (v) => { value = v; });
      if (changed) return { stmt: { ...(s as object), init, value } as unknown as Stmt, changed };
      return { stmt: s, changed };
    }
    case 'VarDecls': {
      const vs = s as VarDecls;
      let decls = vs.decls;
      if (vs.decls) {
        decls = vs.decls.map((d) => {
          if ((d as unknown as { kind: string }).kind !== 'VarDecl') return d;
          const vd = d as VarDecl;
          if (isAwait(vd.init) || !vd.init) return d;
          const r = liftExpr(vd.init, l);
          // Input is guaranteed non-Await (guard above); the lifted output
          // is an Ident reference to the hoisted temp.
          if (!r.changed) return d;
          return { ...vd, init: r.expr as unknown as VarDecl['init'] };
        });
        if (decls.some((d, i) => d !== vs.decls[i])) changed = true;
      }
      if (changed) return { stmt: { ...vs, decls } as unknown as Stmt, changed };
      return { stmt: s, changed };
    }
    case 'If': {
      const n = s as If;
      let test = n.test;
      exprField(() => test, (v) => { test = v; });
      const cons = liftOneStmt(n.consequent);
      const alt = n.alternate ? liftOneStmt(n.alternate) : null;
      if (changed || cons !== n.consequent || (n.alternate && alt !== n.alternate)) {
        return { stmt: { ...n, test, consequent: cons ?? n.consequent, alternate: (alt ?? n.alternate ?? null) as If['alternate'] } as unknown as Stmt, changed: true };
      }
      return { stmt: s, changed };
    }
    case 'While': {
      const n = s as While;
      let test = n.test;
      exprField(() => test, (v) => { test = v; });
      const body = liftBlockStmt(n.body);
      if (changed || body !== n.body) return { stmt: { ...n, test, body } as unknown as Stmt, changed: true };
      return { stmt: s, changed };
    }
    case 'DoWhile': {
      const n = s as DoWhile;
      let test = n.test;
      exprField(() => test, (v) => { test = v; });
      const body = liftBlockStmt(n.body);
      if (changed || body !== n.body) return { stmt: { ...n, test, body } as unknown as Stmt, changed: true };
      return { stmt: s, changed };
    }
    case 'For': {
      const n = s as For;
      const init = liftOneStmt(n.init ?? null);
      if (init !== (n.init ?? null)) changed = true;
      let test = n.test ?? null;
      exprField(() => test, (v) => { test = v; });
      let update = n.update ?? null;
      exprField(() => update, (v) => { update = v; });
      const body = liftBlockStmt(n.body);
      if (changed || body !== n.body) {
        return { stmt: { ...n, init: (init ?? undefined) as For['init'], test: (test ?? undefined) as For['test'], update: (update ?? undefined) as For['update'], body } as unknown as Stmt, changed: true };
      }
      return { stmt: s, changed };
    }
    case 'ForOf': {
      const n = s as ForOf;
      let iterable = n.iterable;
      exprField(() => iterable, (v) => { iterable = v; });
      const body = liftBlockStmt(n.body);
      if (changed || body !== n.body) return { stmt: { ...n, iterable, body } as unknown as Stmt, changed: true };
      return { stmt: s, changed };
    }
    case 'ForIn': {
      const n = s as ForIn;
      let iterable = n.iterable;
      exprField(() => iterable, (v) => { iterable = v; });
      const body = liftBlockStmt(n.body);
      if (changed || body !== n.body) return { stmt: { ...n, iterable, body } as unknown as Stmt, changed: true };
      return { stmt: s, changed };
    }
    case 'TryCatch': {
      const n = s as TryCatch;
      const body = liftBlock(n.body, l);
      let catchesChanged = false;
      const catches = n.catches?.map((c) => {
        const cb = liftBlock(c.body, l);
        if (cb !== c.body) catchesChanged = true;
        return cb !== c.body ? { ...c, body: cb } : c;
      });
      const fin = liftBlock(n.finally ?? null, l);
      if (body !== n.body || catchesChanged || fin !== (n.finally ?? null)) {
        return { stmt: { ...n, body, catches, finally: (fin ?? n.finally) as TryCatch['finally'] } as unknown as Stmt, changed: true };
      }
      return { stmt: s, changed };
    }
    case 'Switch': {
      const n = s as Switch;
      let discriminant = n.discriminant;
      exprField(() => discriminant, (v) => { discriminant = v; });
      let casesChanged = false;
      const cases = n.cases?.map((c: SwitchCase) => {
        let caseChanged = false;
        let test = c.test ?? null;
        if (test) {
          const r = liftExpr(test, l);
          if (r.changed) { changed = true; caseChanged = true; test = r.expr as Expression; }
        }
        const rb = liftStmts(c.body, l);
        if (rb.changed) casesChanged = caseChanged = true;
        return caseChanged ? { ...c, test: (test ?? undefined) as SwitchCase['test'], body: rb.stmts } : c;
      });
      if (changed || casesChanged) return { stmt: { ...n, discriminant, cases } as unknown as Stmt, changed: true };
      return { stmt: s, changed };
    }
    case 'Unsafe': {
      const n = s as Unsafe;
      const body = liftBlock(n.body, l);
      if (body !== n.body) return { stmt: { ...n, body } as unknown as Stmt, changed: true };
      return { stmt: s, changed };
    }
    case 'Spawn':
      // Spawn body runs on its own thread — no async context to lift
      return { stmt: s, changed: false };
    default:
      // Break/Continue/Native/Empty…: no expressions with awaits
      return { stmt: s, changed: false };
  }

  function liftOneStmt(inner: Stmt | null | undefined): Stmt | null | undefined {
    if (!inner) return inner;
    const r = liftStmt(inner, l);
    if (r.changed) changed = true;
    return r.stmt;
  }
  function liftBlockStmt(inner: Stmt): Stmt {
    if ((inner as unknown as { kind: string }).kind === 'Block') {
      return liftBlock(inner as Block, l) as Block as Stmt;
    }
    return liftOneStmt(inner) ?? inner;
  }
}

// Lift awaits in a statement list; hoisted temp decls are prepended in order.
export function liftStmts(stmts: Stmt[] | null | undefined, l: LiftState): { stmts: Stmt[]; changed: boolean } {
  if (!stmts) return { stmts: stmts ?? [], changed: false };
  const out: Stmt[] = [];
  let changed = false;
  for (const s of stmts) {
    if (!s) { out.push(s); continue; }
    if (isAwaitHost(s)) { out.push(s); continue; }
    const before = l.decls.length;
    const r = liftStmt(s, l);
    if (r.changed) changed = true;
    // Nested hoists (from inner blocks) stay inside their statement — only
    // decls hoisted by THIS statement go before it
    const hoisted = l.decls.slice(before);
    if (hoisted.length) l.decls.length = before;
    for (const d of hoisted) out.push(d);
    out.push(r.stmt ?? s);
  }
  return { stmts: out, changed };
}

// Entry point: apply to an async fn body. Returns the same block when there
// is nothing to lift.
export function liftAwaits(body: Block | null | undefined): Block | null | undefined {
  if (!body) return body;
  const l: LiftState = { count: 0, decls: [] };
  const r = liftStmts(body.body, l);
  if (!r.changed) return body;
  return { ...body, body: r.stmts };
}
