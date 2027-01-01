// TSClang Parser
// Produces an AST from a token stream.

import { TK, KEYWORDS } from './lexer.js';
import { TscError } from './error.js';
import type {
  Token, Program, Stmt, Expression, TypeAnn, Block, Call,
  Param, Decorator, Argument, ObjLitProp, ImportName,
  SwitchCase, CatchClause, ClassMember, ArrayPatternElement,
  TypeRef, MethodSig, PropSig, MatchPattern, MatchObjLitDiscriminator, Enum,
} from '@tsclang/ast';

export function parse(tokens: Token[], filename: string = '<input>', src: string | null = null): { ast: Program; errors: TscError[] } {
  let pos = 0;
  const errors: TscError[] = [];

  const STMT_KEYWORDS = new Set([
    'let', 'const', 'var', 'function', 'async', 'class', 'interface', 'enum',
    'type', 'return', 'if', 'for', 'while', 'do', 'break', 'continue',
    'throw', 'try', 'switch', 'import', 'export', 'native', 'unsafe',
    'spawn', 'declare', 'extension', 'decorator',
  ]);

  function syncToRecovery() {
    const max = tokens.length;
    let depth = 0;
    while (pos < max) {
      const t = tokens[pos];
      if (t.type === TK.LBRACE) { depth++; pos++; continue; }
      if (t.type === TK.RBRACE) {
        if (depth > 0) { depth--; pos++; continue; }
        return;
      }
      if (depth > 0) { pos++; continue; }
      if (t.type === TK.SEMI) { pos++; return; }
      if (t.type === TK.EOF) return;
      if (t.type === TK.IDENT && STMT_KEYWORDS.has(t.value)) return;
      pos++;
    }
  }

  function cur()  { return tokens[pos]; }
  function peek(n = 1) { return tokens[pos + n]; }
  function done() { return cur().type === TK.EOF; }

  function err(msg: string, tok: Token = cur()): never {
    throw new TscError(msg, {
      filename,
      line:   tok.line,
      col:    tok.col,
      endCol: tok.endCol,
      src,
    });
  }

  function eat(type: string, value: string | null = null) {
    const t = cur();
    if (t.type !== type) err(`Expected ${type}${value ? ' "' + value + '"' : ''}, got ${t.type} "${t.value}"`);
    if (value !== null && t.value !== value) err(`Expected "${value}", got "${t.value}"`);
    pos++;
    return t;
  }

  function tryEat(type: string, value: string | null = null) {
    const t = cur();
    if (t.type !== type) return null;
    if (value !== null && t.value !== value) return null;
    pos++;
    return t;
  }

  function eatSemi() { tryEat(TK.SEMI); } // optional semicolons

  function checkThrowsTypes(types: TypeAnn[]) {
    for (const t of types) {
      if (t.kind === 'TypeRef' && t.name === 'never') err('"never" cannot be used in "throws"');
    }
  }

  // Eat a closing '>' for type args; handles >> and >>> by splitting them into single GT tokens
  function eatGT() {
    if (cur().type === TK.RSHIFT) {
      // '>>' → split into two '>' tokens, consume one
      tokens.splice(pos, 1,
        { type: TK.GT, value: '>', line: cur().line, col: cur().col, endCol: cur().col + 1 },
        { type: TK.GT, value: '>', line: cur().line, col: cur().col + 1, endCol: cur().col + 2 });
    } else if (cur().type === TK.RSHIFTU) {
      // '>>>' → split into three '>' tokens, consume one
      tokens.splice(pos, 1,
        { type: TK.GT, value: '>', line: cur().line, col: cur().col, endCol: cur().col + 1 },
        { type: TK.GT, value: '>', line: cur().line, col: cur().col + 1, endCol: cur().col + 2 },
        { type: TK.GT, value: '>', line: cur().line, col: cur().col + 2, endCol: cur().col + 3 });
    }
    eat(TK.GT);
  }

  // -------------------------------------------------------------------------
  // Type annotation  e.g. : i32 | null, : string[], : Map<K,V>
  // -------------------------------------------------------------------------
  function parseTypeAnnotation(): TypeAnn {
    return parseTypeUnion();
  }

  function parseTypeUnion(): TypeAnn {
    let t: TypeAnn = parseTypeSingle();
    while (cur().type === TK.PIPE) {
      eat(TK.PIPE);
      const right = parseTypeSingle();
      t = { kind: 'TypeUnion', types: [t, right] };
    }
    return t;
  }

  function parseTypeSingle(): TypeAnn {
    // Parenthesized type or function type: (T1, T2) => R or ((T) => R)[]
    if (cur().type === TK.LPAREN) {
      // Lookahead: scan for matching ')' and check if followed by '=>'
      let depth = 0, k = pos;
      while (k < tokens.length) {
        if (tokens[k].type === TK.LPAREN) depth++;
        else if (tokens[k].type === TK.RPAREN) { depth--; if (depth === 0) break; }
        k++;
      }
      const afterParen = tokens[k + 1]?.type;
      if (afterParen === TK.ARROW) {
        // Function type: (T1, T2, ...) => R
        eat(TK.LPAREN);
        const paramTypes: TypeAnn[] = [];
        while (cur().type !== TK.RPAREN) {
          // Allow optional param name before type: (x: i32) or just (i32)
          if (cur().type === TK.IDENT && peek().type === TK.COLON) {
            eat(TK.IDENT); eat(TK.COLON);
          }
          paramTypes.push(parseTypeUnion());
          tryEat(TK.COMMA);
        }
        eat(TK.RPAREN);
        eat(TK.ARROW);
        const ret = parseTypeUnion();
        let t: TypeAnn = { kind: 'TypeFunc', params: paramTypes, ret };
        while (cur().type === TK.LBRACK && peek().type === TK.RBRACK) {
          eat(TK.LBRACK); eat(TK.RBRACK);
          t = { kind: 'TypeArray', element: t } as TypeAnn;
        }
        return t;
      } else {
        // Grouped type: ((T) => R)[] — parse inner and apply array suffix
        eat(TK.LPAREN);
        let t: TypeAnn = parseTypeUnion();
        eat(TK.RPAREN);
        while (cur().type === TK.LBRACK && peek().type === TK.RBRACK) {
          eat(TK.LBRACK); eat(TK.RBRACK);
          t = { kind: 'TypeArray', element: t } as TypeAnn;
        }
        return t;
      }
    }

    // Pointer type: *T
    if (cur().type === TK.STAR) {
      eat(TK.STAR);
      const pointee = parseTypeSingle();
      return { kind: 'TypePointer', pointee };
    }

    // String literal type: "north"
    if (cur().type === TK.STRING) {
      const val = eat(TK.STRING).value;
      return { kind: 'TypeLiteral', litKind: 'string', value: val };
    }

    // Number literal type: 42, or negative: -1 (type Neg = -1 | 1)
    if (cur().type === TK.MINUS && peek().type === TK.NUMBER) {
      eat(TK.MINUS);
      const val = '-' + eat(TK.NUMBER).value;
      return { kind: 'TypeLiteral', litKind: 'number', value: val };
    }
    if (cur().type === TK.NUMBER) {
      const val = eat(TK.NUMBER).value;
      return { kind: 'TypeLiteral', litKind: 'number', value: val };
    }
    // Boolean literal type: true / false (type Bool = true | false)
    if (cur().type === TK.BOOL) {
      const val = eat(TK.BOOL).value;
      return { kind: 'TypeLiteral', litKind: 'boolean', value: val };
    }
    if (cur().type === TK.BIGINT) {
      err('bigint literal types are not supported; annotate with i64/u64 instead');
    }

    // null/undefined in type position: i32 | null
    if (cur().type === TK.NULL) {
      eat(TK.NULL);
      return { kind: 'TypeRef', name: 'null', typeArgs: [] };
    }

    // Tuple type: [T1, T2] or readonly [T1, T2] or labeled [x: T, y: T]
    {
      let isTupleReadonly = false;
      if (cur().type === TK.IDENT && cur().value === 'readonly' && peek().type === TK.LBRACK) {
        eat(TK.IDENT); // consume 'readonly'
        isTupleReadonly = true;
      }
      if (cur().type === TK.LBRACK) {
        eat(TK.LBRACK);
        const elements: { typeAnn: TypeAnn; label: string | null; rest: boolean; optional: boolean }[] = [];
        while (cur().type !== TK.RBRACK) {
          let label: string | null = null;
          let rest = false;
          let optional = false;
          if (cur().type === TK.SPREAD) { eat(TK.SPREAD); rest = true; }
          // Labeled element: name: T (but not rest)
          if (!rest && cur().type === TK.IDENT && peek().type === TK.COLON) {
            label = eat(TK.IDENT).value;
            eat(TK.COLON);
          }
          const elemType = parseTypeUnion();
          if (!rest && cur().type === TK.QUEST) { eat(TK.QUEST); optional = true; }
          elements.push({ typeAnn: elemType, label, rest, optional });
          tryEat(TK.COMMA);
        }
        eat(TK.RBRACK);
        // Structural tuple validations
        const restCount = elements.filter(e => e.rest).length;
        if (restCount > 1) err('tuple cannot have more than one rest element');
        const restIdx = elements.findIndex(e => e.rest);
        if (restIdx !== -1 && restIdx !== elements.length - 1) err('rest element must be the last element in a tuple');
        const hasOptional = elements.some(e => e.optional);
        const hasRest = restCount > 0;
        if (hasOptional && hasRest) err('tuple cannot have both optional and rest elements');
        if (hasOptional) {
          let seenOptional = false;
          for (const el of elements) {
            if (el.optional) { seenOptional = true; }
            else if (seenOptional) err('optional tuple element must be at the end');
          }
        }
        const hasLabeled = elements.some(e => e.label);
        const hasUnlabeled = elements.some(e => !e.label && !e.rest);
        if (hasLabeled && hasUnlabeled) err('tuple labels must be all-or-nothing: mix of labeled and unlabeled elements');
        for (const el of elements) {
          if (el.label === 'length') err('"length" is a reserved label for tuples');
        }
        let t: TypeAnn = { kind: 'TypeTuple', elements, readonly: isTupleReadonly } as unknown as TypeAnn;
        // Array suffix: [T1, T2][]
        while (cur().type === TK.LBRACK && peek().type === TK.RBRACK) {
          eat(TK.LBRACK); eat(TK.RBRACK);
          t = { kind: 'TypeArray', element: t } as TypeAnn;
        }
        return t;
      }
      // If we consumed 'readonly' but didn't find '[', put back is not possible
      // but this case shouldn't happen in valid code (readonly is only for arrays/tuples in types)
    }

    // Inline object type: { x: f64; y: f64 } or { getX(): i32; }
    if (cur().type === TK.LBRACE) {
      eat(TK.LBRACE);
      const fields: { name: string; typeAnn: TypeAnn; optional: boolean; isMethod?: boolean }[] = [];
      while (cur().type !== TK.RBRACE) {
        const fname = eat(TK.IDENT).value;
        const fopt = tryEat(TK.QUEST) !== null;
        if (cur().type === TK.LPAREN) {
          // Method signature: name(params): returnType
          eat(TK.LPAREN);
          while (cur().type !== TK.RPAREN) { parseTypeAnnotation(); tryEat(TK.COMMA); }
          eat(TK.RPAREN);
          eat(TK.COLON);
          const retType = parseTypeUnion();
          fields.push({ name: fname, typeAnn: { kind: 'TypeFunc', params: [], ret: retType }, optional: fopt, isMethod: true });
        } else {
          eat(TK.COLON);
          const ftype = parseTypeUnion();
          fields.push({ name: fname, typeAnn: ftype, optional: fopt });
        }
        tryEat(TK.SEMI); tryEat(TK.COMMA);
      }
      eat(TK.RBRACE);
      return { kind: 'TypeObject', fields } as unknown as TypeAnn;
    }

    // Optional prefix: Ref<T>, Mut<T>, Arc<T>, Weak<T>, etc.
    // keyof T in type position
    if (cur().type === TK.IDENT && cur().value === 'keyof') {
      eat(TK.IDENT);
      const target = parseTypeSingle();
      return { kind: 'TypeKeyOf', target } as unknown as TypeAnn;
    }

    // typeof X in type position (e.g. ReturnType<typeof fn>)
    if (cur().type === TK.IDENT && cur().value === 'typeof') {
      eat(TK.IDENT);
      const targetName = eat(TK.IDENT).value;
      return { kind: 'TypeTypeof', name: targetName };
    }

    let name = '';
    if (cur().type === TK.IDENT) {
      name = eat(TK.IDENT).value;
    }

    let typeArgs: TypeAnn[] = [];
    if (cur().type === TK.LT) {
      eat(TK.LT);
      typeArgs.push(parseTypeUnion());
      while (tryEat(TK.COMMA)) typeArgs.push(parseTypeUnion());
      eatGT();
    }

    let t: TypeAnn = { kind: 'TypeRef', name, typeArgs };

    // Fixed-size array suffix: T[N]
    if (cur().type === TK.LBRACK && peek().type === TK.NUMBER) {
      eat(TK.LBRACK);
      const sizeTok = eat(TK.NUMBER);
      eat(TK.RBRACK);
      return { kind: 'TypeFixedArray', element: t, size: parseInt(sizeTok.value, 10) } as TypeAnn;
    }

    // Array suffix: T[]
    while (cur().type === TK.LBRACK && peek().type === TK.RBRACK) {
      eat(TK.LBRACK); eat(TK.RBRACK);
      t = { kind: 'TypeArray', element: t } as TypeAnn;
    }

    return t;
  }

  // -------------------------------------------------------------------------
  // Decorators  @name, @name(args)
  // -------------------------------------------------------------------------
  function parseDecorators(): Decorator[] {
    const decorators: Decorator[] = [];
    while (cur().type === TK.AT) {
      eat(TK.AT);
      let name = eat(TK.IDENT).value;
      // dotted decorators: @some.name etc.
      while (cur().type === TK.DOT) { eat(TK.DOT); name += '.' + eat(TK.IDENT).value; }
      let args: Expression[] | null = null;
      if (cur().type === TK.LPAREN) {
        eat(TK.LPAREN);
        // #399 stage 2: named decorator args (`@alloc(strategy: "heap")`) —
        // IDENT + COLON lookahead packs them into ONE synthetic ObjLit arg;
        // consumers read it via ctx._allocNamedArgs().
        if (cur().type === TK.IDENT && peek().type === TK.COLON) {
          const props: ObjLitProp[] = [];
          while (cur().type !== TK.RPAREN) {
            const key = eat(TK.IDENT).value;
            eat(TK.COLON);
            props.push({ key, value: parseExpr() });
            tryEat(TK.COMMA);
          }
          eat(TK.RPAREN);
          decorators.push({ name, args: [{ kind: 'ObjLit', props } as unknown as Expression] } as unknown as Decorator);
          continue;
        }
        args = [];
        while (cur().type !== TK.RPAREN) {
          args.push(parseExpr());
          tryEat(TK.COMMA);
        }
        eat(TK.RPAREN);
      }
      decorators.push({ name, args } as unknown as Decorator);
    }
    return decorators;
  }

  // -------------------------------------------------------------------------
  // Statements
  // -------------------------------------------------------------------------
  function parseProgram(): Program {
    const body: Stmt[] = [];
    while (!done()) {
      if (cur().type === TK.HASH) {
        errors.push(new TscError(`SyntaxError: unexpected '#[...]' directive; use CLI flags (--target, --allocator, --scheduler) or tsc.package.json instead`, {
          kind: 'error', filename, line: cur().line, col: cur().col, endCol: cur().col + 1, src, label: null, spans: [], help: ['replace #[target(avr)] with: --target avr (CLI) or {"target":"avr"} in tsc.package.json'], notes: [], code: null,
        }));
        pos++;
        if (cur()?.type === TK.LBRACK) {
          pos++;
          let depth = 1;
          while (!done() && depth > 0) {
            if (cur().type === TK.LBRACK) depth++;
            else if (cur().type === TK.RBRACK) { depth--; if (depth === 0) break; }
            pos++;
          }
          if (cur()?.type === TK.RBRACK) pos++;
        }
        continue;
      }
      try {
        const s = parseStmt();
        if (s.kind === 'VarDecls') s.decls.forEach(d => body.push(d));
        else body.push(s);
      } catch (e: unknown) {
        if ((e as { isTscError?: boolean }).isTscError) {
          errors.push(e as TscError);
          const beforePos = pos;
          syncToRecovery();
          if (pos === beforePos && !done()) pos++;
        } else {
          throw e;
        }
      }
    }
    return { kind: 'Program', body };
  }

  function parseStmt(preConsumedDecorators: Decorator[] = []): Stmt {
    const decorators = preConsumedDecorators.length > 0 ? preConsumedDecorators : parseDecorators();

    const t = cur();

    if (t.type === TK.IDENT && t.value === 'import') return parseImport() as Stmt;
    if (t.type === TK.IDENT && t.value === 'export') return parseExport(decorators) as Stmt;
    if (t.type === TK.IDENT && t.value === 'let')    return parseVarDecl('let', decorators) as Stmt;
    if (t.type === TK.IDENT && t.value === 'const')  return parseVarDecl('const', decorators) as Stmt;
    if (t.type === TK.IDENT && t.value === 'var')    return parseVarDecl('var', decorators) as Stmt;
    if (t.type === TK.IDENT && t.value === 'function')  return parseFunctionDecl(decorators) as Stmt;
    if (t.type === TK.IDENT && t.value === 'decorator' && pos + 1 < tokens.length && tokens[pos + 1]?.value === 'function') {
      pos++; // eat 'decorator'
      const decl = parseFunctionDecl(decorators) as Stmt;
      (decl as unknown as Record<string, unknown>).isDecorator = true;
      return decl;
    }
    if (t.type === TK.IDENT && t.value === 'extension') return parseExtensionFunc() as Stmt;
    if (t.type === TK.IDENT && t.value === 'async')  return parseAsyncDecl(decorators) as Stmt;
    if (t.type === TK.IDENT && t.value === 'class')  return parseClassDecl(decorators) as Stmt;
    if (t.type === TK.IDENT && t.value === 'interface') return parseInterface() as Stmt;
    if (t.type === TK.IDENT && t.value === 'enum')   return parseEnum() as Stmt;
    if (t.type === TK.IDENT && t.value === 'type')   return parseTypeAlias() as Stmt;
    if (t.type === TK.IDENT && t.value === 'return') return parseReturn() as Stmt;
    if (t.type === TK.IDENT && t.value === 'if')     return parseIf() as Stmt;
    if (t.type === TK.IDENT && t.value === 'for')    return parseFor() as Stmt;
    if (t.type === TK.IDENT && t.value === 'while')  return parseWhile() as Stmt;
    if (t.type === TK.IDENT && t.value === 'do')     return parseDoWhile() as Stmt;
    if (t.type === TK.IDENT && t.value === 'break') {
      eat(TK.IDENT);
      const label = (cur().type === TK.IDENT && !KEYWORDS.has(cur().value) && cur().type !== TK.SEMI)
        ? eat(TK.IDENT).value : null;
      eatSemi();
      return { kind: 'Break', label };
    }
    if (t.type === TK.IDENT && t.value === 'continue') {
      eat(TK.IDENT);
      const label = (cur().type === TK.IDENT && !KEYWORDS.has(cur().value) && cur().type !== TK.SEMI)
        ? eat(TK.IDENT).value : null;
      eatSemi();
      return { kind: 'Continue', label };
    }
    if (t.type === TK.IDENT && t.value === 'throw')  return parseThrow() as Stmt;
    if (t.type === TK.IDENT && t.value === 'try')    return parseTryCatch() as Stmt;
    if (t.type === TK.IDENT && t.value === 'switch') return parseSwitch() as Stmt;
    if (t.type === TK.IDENT && t.value === 'native') return parseNative() as Stmt;
    if (t.type === TK.IDENT && t.value === 'unsafe') return parseUnsafe() as Stmt;
    if (t.type === TK.IDENT && t.value === 'spawn')  return parseSpawn() as Stmt;
    if (t.type === TK.IDENT && t.value === 'declare') return parseDeclare();
    if (t.type === TK.LBRACE) return parseBlock();

    if (decorators.length > 0) {
      // #233: a decorator must annotate a declaration. This used to be
      // silently swallowed into a dummy ExprStmt — now it is a parse error,
      // while an unknown-but-placed decorator is only warning[W015] (codegen).
      errors.push(new TscError(`SyntaxError: decorator '${decorators.map((d) => '@' + d.name).join(' ')}' must precede a declaration`, {
        kind: 'error', filename, line: t.line, col: t.col, endCol: t.endCol, src, label: null, spans: [],
        help: ['a decorator can only annotate a class, function, let/const/var, or export declaration'],
        notes: [], code: null,
      }));
      eatSemi();
      return { kind: 'ExprStmt', expr: { kind: 'Literal', litType: 'number', value: '0' } };
    }

    // Labeled statement: IDENT: stmt
    if (t.type === TK.IDENT && !KEYWORDS.has(t.value) && peek().type === TK.COLON) {
      const label = eat(TK.IDENT).value;
      eat(TK.COLON);
      const body: Stmt = parseStmt();
      return { kind: 'Labeled', label, body };
    }

    // Expression statement
    const exprLine = cur().line;
    const expr = parseExpr();
    eatSemi();
    return { kind: 'ExprStmt', expr, line: exprLine };
  }

  function parseDeclare(): Stmt {
    eat(TK.IDENT, 'declare');
    if (cur().type === TK.IDENT && (cur().value === 'const' || cur().value === 'let')) {
      const varKind = eat(TK.IDENT).value;
      const name = eat(TK.IDENT).value;
      eat(TK.COLON);
      const typeAnn = parseTypeAnnotation();
      let init: Expression | null = null;
      if (tryEat(TK.EQ)) init = parseExpr();
      eatSemi();
      return { kind: 'DeclareConst', name, typeAnn, init } as unknown as Stmt;
    }
    if (cur().type === TK.IDENT && cur().value === 'function') {
      eat(TK.IDENT, 'function');
      const name = eat(TK.IDENT).value;
      const params = parseParams();
      let returnType: TypeAnn | null = null;
      if (tryEat(TK.COLON)) returnType = parseTypeAnnotation();
      eatSemi();
      return { kind: 'DeclareFunction', name, params, returnType } as unknown as Stmt;
    }
    // declare module "name" { ... } → ambient module declaration (declaration merging)
    if (cur().type === TK.IDENT && cur().value === 'module') {
      eat(TK.IDENT, 'module');
      const moduleName = eat(TK.STRING).value;
      eat(TK.LBRACE);
      const body: Stmt[] = [];
      while (!done() && cur().type !== TK.RBRACE) {
        if (cur().type === TK.IDENT && cur().value === 'function') {
          eat(TK.IDENT, 'function');
          const name = eat(TK.IDENT).value;
          const params = parseParams();
          let returnType: TypeAnn | null = null;
          if (tryEat(TK.COLON)) returnType = parseTypeAnnotation();
          eatSemi();
          body.push({ kind: 'DeclareFunction', name, params, returnType } as unknown as Stmt);
        } else if (cur().type === TK.IDENT && (cur().value === 'const' || cur().value === 'let')) {
          const varKind = eat(TK.IDENT).value;
          const name = eat(TK.IDENT).value;
          eat(TK.COLON);
          const typeAnn = parseTypeAnnotation();
          eatSemi();
          body.push({ kind: 'DeclareConst', name, typeAnn });
        } else {
          // Skip unknown
          while (!done() && cur().type !== TK.SEMI && cur().type !== TK.RBRACE) pos++;
          tryEat(TK.SEMI);
        }
      }
      eat(TK.RBRACE);
      return { kind: 'DeclareModule', moduleName, body };
    }
    if (cur().type === TK.IDENT && cur().value === 'platform') {
      eat(TK.IDENT, 'platform');
      eat(TK.LBRACE);
      const fields: Record<string, unknown> = {};
      while (!done() && cur().type !== TK.RBRACE) {
        if (cur().type !== TK.IDENT) { pos++; continue; }
        const key = eat(TK.IDENT).value;
        if (!tryEat(TK.COLON)) continue;
        let val: string | boolean | number | null = null;
        if (cur().type === TK.STRING)      val = eat(TK.STRING).value;
        else if (cur().type === TK.BOOL)   val = eat(TK.BOOL).value === 'true';
        else if (cur().type === TK.NUMBER) val = Number(eat(TK.NUMBER).value);
        if (val !== null) fields[key] = val;
      }
      eat(TK.RBRACE);
      return { kind: 'DeclarePlatform', fields };
    }
    // Skip unknown declare forms
    while (!done() && cur().type !== TK.SEMI && cur().type !== TK.RBRACE) pos++;
    tryEat(TK.SEMI);
    return { kind: 'Noop' };
  }

  function parseImport() {
    eat(TK.IDENT, 'import');
    // import type { X } from "..." — type-only imports (compile-time only, no C emit)
    const isTypeOnly = cur().type === TK.IDENT && cur().value === 'type';
    if (isTypeOnly) eat(TK.IDENT, 'type');
    const names: (ImportName | string)[] = [];
    let namespace = false;
    if (tryEat(TK.LBRACE)) {
      while (cur().type !== TK.RBRACE) {
        const name = eat(TK.IDENT).value;
        if (cur().type === TK.IDENT && cur().value === 'as') {
          eat(TK.IDENT, 'as');
          const alias = eat(TK.IDENT).value;
          names.push({ name, alias });
        } else {
          names.push(name);
        }
        tryEat(TK.COMMA);
      }
      eat(TK.RBRACE);
    } else if (cur().type !== TK.IDENT || cur().value !== 'from') {
      // Namespace import: import X from "./module"
      names.push(eat(TK.IDENT).value);
      namespace = true;
    }
    eat(TK.IDENT, 'from');
    const source = eat(TK.STRING).value;
    eatSemi();
    return { kind: 'Import', names, source, namespace, typeOnly: isTypeOnly };
  }

  function parseExport(preConsumedDecorators: Decorator[] = []) {
    eat(TK.IDENT, 'export');
    if (cur().type === TK.IDENT && cur().value === 'default') {
      eat(TK.IDENT);
      const decl: Stmt = parseStmt();
      return { kind: 'Export', default: true, decl };
    }
    // export { X, Y } from "./module"  OR  export { X, Y }
    if (cur().type === TK.LBRACE) {
      eat(TK.LBRACE);
      const names: (ImportName | string)[] = [];
      while (cur().type !== TK.RBRACE) {
        const name = eat(TK.IDENT).value;
        if (cur().type === TK.IDENT && cur().value === 'as') {
          eat(TK.IDENT, 'as');
          const alias = eat(TK.IDENT).value;
          names.push({ name, alias });
        } else {
          names.push(name);
        }
        tryEat(TK.COMMA);
      }
      eat(TK.RBRACE);
      let source: string | null = null;
      if (cur().type === TK.IDENT && cur().value === 'from') {
        eat(TK.IDENT, 'from');
        source = eat(TK.STRING).value;
      }
      eatSemi();
      return { kind: 'ExportFrom', names, source };
    }
    const innerDecs = parseDecorators();
    const allDecs = [...preConsumedDecorators, ...innerDecs];
    const decl: Stmt = parseStmt(allDecs);
    return { kind: 'Export', default: false, decl };
  }

  function parseVarDecl(kind: string, decorators: Decorator[] = []) {
    const startLine = cur().line;
    eat(TK.IDENT, kind);
    // const enum Foo { ... }
    if (kind === 'const' && cur().type === TK.IDENT && cur().value === 'enum') {
      const node = parseEnum();
      (node as Enum).isConst = true;
      return node;
    }

    const decls = [parseOneDeclarator(kind, decorators, startLine)];
    while (tryEat(TK.COMMA)) {
      decls.push(parseOneDeclarator(kind, [], cur().line));
    }
    eatSemi();
    if (decls.length === 1) return decls[0];
    return { kind: 'VarDecls', decls, line: startLine };
  }

  function parseOneDeclarator(kind: string, decorators: Decorator[], line: number) {
    if (cur().type === TK.LBRACE) {
      const pattern = parseObjectPattern();
      let typeAnn: TypeAnn | null = null;
      if (tryEat(TK.COLON)) typeAnn = parseTypeAnnotation();
      eat(TK.EQ);
      const init = parseExpr();
      return { kind: 'VarDestructObj', varKind: kind, pattern, typeAnn, init, line };
    }
    if (cur().type === TK.LBRACK) {
      const pattern = parseArrayPattern();
      let typeAnn: TypeAnn | null = null;
      if (tryEat(TK.COLON)) typeAnn = parseTypeAnnotation();
      eat(TK.EQ);
      const init = parseExpr();
      return { kind: 'VarDestructArr', varKind: kind, pattern, typeAnn, init, line };
    }
    return parseSingleDeclarator(kind, decorators, line);
  }

  function parseSingleDeclarator(kind: string, decorators: Decorator[], line: number) {
    const name = eat(TK.IDENT).value;
    let typeAnn: TypeAnn | null = null;
    let optionalVar = false;
    if (cur().type === TK.QUEST && peek().type === TK.COLON) {
      eat(TK.QUEST);
      optionalVar = true;
    }
    if (tryEat(TK.COLON)) typeAnn = parseTypeAnnotation();
    if (optionalVar && typeAnn) {
      typeAnn = { kind: 'TypeUnion', types: [typeAnn, { kind: 'TypeRef', name: 'null', typeArgs: [] }] };
    }
    let init: Expression | null = null;
    if (tryEat(TK.EQ)) init = parseExpr();
    if (optionalVar && !init) init = { kind: 'Literal', litType: 'null', value: 'null' };
    return { kind: 'VarDecl', varKind: kind, name, typeAnn, init, decorators, line };
  }

  function parseObjectPattern() {
    eat(TK.LBRACE);
    const props: { name: string; alias: string; defaultVal: Expression | null }[] = [];
    while (cur().type !== TK.RBRACE) {
      const name = eat(TK.IDENT).value;
      let alias = name, defaultVal: Expression | null = null;
      if (tryEat(TK.COLON)) alias = eat(TK.IDENT).value;
      if (tryEat(TK.EQ)) defaultVal = parseExpr();
      props.push({ name, alias, defaultVal });
      tryEat(TK.COMMA);
    }
    eat(TK.RBRACE);
    return props;
  }

  function parseArrayPattern() {
    eat(TK.LBRACK);
    const elems: (ArrayPatternElement | null)[] = [];
    while (cur().type !== TK.RBRACK) {
      if (tryEat(TK.COMMA)) { elems.push(null); continue; }
      if (cur().type === TK.SPREAD) {
        eat(TK.SPREAD);
        elems.push({ rest: true, name: eat(TK.IDENT).value });
      } else {
        elems.push({ rest: false, name: eat(TK.IDENT).value });
      }
      tryEat(TK.COMMA);
    }
    eat(TK.RBRACK);
    return elems;
  }

  function parseFunctionDecl(decorators: Decorator[] = []) {
    let generator = false;
    eat(TK.IDENT, 'function');
    if (tryEat(TK.STAR)) generator = true;
    const name = cur().type === TK.IDENT ? eat(TK.IDENT).value : null;
    // Type parameters: function foo<T>(...)
    let typeParams: { name: string; constraint: TypeAnn | null }[] = [];
    if (cur().type === TK.LT) {
      eat(TK.LT);
      while (cur().type !== TK.GT) {
        const tpName = eat(TK.IDENT).value;
        let constraint: TypeAnn | null = null;
        if (cur().type === TK.IDENT && cur().value === 'implements') {
          eat(TK.IDENT);
          constraint = parseTypeAnnotation();
        }
        typeParams.push({ name: tpName, constraint });
        tryEat(TK.COMMA);
      }
      eat(TK.GT);
    }
    const params = parseParams();
    let returnType: TypeAnn | null = null;
    if (tryEat(TK.COLON)) returnType = parseTypeAnnotation();
    // throws annotation
    let throwsTypes: TypeAnn[] = [];
    if (cur().type === TK.IDENT && cur().value === 'throws') {
      eat(TK.IDENT);
      if (cur().type !== TK.LBRACE && cur().type !== TK.SEMI) {
        throwsTypes.push(parseTypeAnnotation());
        while (cur().type === TK.PIPE) { eat(TK.PIPE); throwsTypes.push(parseTypeAnnotation()); }
        checkThrowsTypes(throwsTypes);
      }
    }
    // Overload signature (no body)
    if (cur().type === TK.SEMI) { eat(TK.SEMI); return { kind: 'FuncOverload', name, params, returnType }; }
    const body = parseBlock();
    return { kind: 'FuncDecl', name, params, returnType, throwsTypes, body, generator, decorators, typeParams };
  }

  function parseExtensionFunc() {
    eat(TK.IDENT, 'extension');
    eat(TK.IDENT, 'function');
    const name = eat(TK.IDENT).value;
    // params: first param must be (this: Type)
    eat(TK.LPAREN);
    eat(TK.IDENT, 'this');
    eat(TK.COLON);
    const thisType = parseTypeAnnotation();
    let params: Param[] = [];
    if (tryEat(TK.COMMA)) {
      while (cur().type !== TK.RPAREN) {
        const pname = eat(TK.IDENT).value;
        let typeAnn: TypeAnn | null = null;
        if (tryEat(TK.COLON)) typeAnn = parseTypeAnnotation();
        params.push({ name: pname, typeAnn });
        tryEat(TK.COMMA);
      }
    }
    eat(TK.RPAREN);
    let returnType: TypeAnn | null = null;
    if (tryEat(TK.COLON)) returnType = parseTypeAnnotation();
    const body = parseBlock();
    return { kind: 'ExtensionFunc', name, thisType, params, returnType, body };
  }

  function parseAsyncDecl(decorators: Decorator[] = []) {
    eat(TK.IDENT, 'async');
    let generator = false;
    eat(TK.IDENT, 'function');
    if (tryEat(TK.STAR)) generator = true;
    const name = eat(TK.IDENT).value;
    const params = parseParams();
    let returnType: TypeAnn | null = null;
    if (tryEat(TK.COLON)) returnType = parseTypeAnnotation();
    let throwsTypes: TypeAnn[] = [];
    if (cur().type === TK.IDENT && cur().value === 'throws') {
      eat(TK.IDENT);
      if (cur().type !== TK.LBRACE && cur().type !== TK.SEMI) {
        throwsTypes.push(parseTypeAnnotation());
        while (cur().type === TK.PIPE) { eat(TK.PIPE); throwsTypes.push(parseTypeAnnotation()); }
        checkThrowsTypes(throwsTypes);
      }
    }
    const body = cur().type === TK.LBRACE ? parseBlock() : null;
    return { kind: 'FuncDecl', name, params, returnType, throwsTypes, body, async: true, generator, decorators };
  }

  function isSideEffectFree(node: Expression | null | undefined): boolean {
    if (!node) return true;
    if (node.kind === 'Literal') return true;
    if (node.kind === 'Ident') return true;
    if (node.kind === 'Unary') return isSideEffectFree(node.expr);
    if (node.kind === 'Binary') return isSideEffectFree(node.left) && isSideEffectFree(node.right);
    if (node.kind === 'Member') return isSideEffectFree(node.object);
    return false; // Call, New, Assign, etc.
  }

  function parseParams() {
    eat(TK.LPAREN);
    const params: Param[] = [];
    let hadRest = false;
    while (cur().type !== TK.RPAREN) {
      if (hadRest) {
        if (cur().type === TK.SPREAD) err('only one rest parameter is allowed');
        err('rest parameter must be the last parameter');
      }
      // Decorator on parameter → error
      if (cur().type === TK.AT) {
        eat(TK.AT);
        const decName = eat(TK.IDENT).value;
        err(`"@${decName}" cannot be applied to parameters`);
      }

      let rest = false;
      if (cur().type === TK.SPREAD) { eat(TK.SPREAD); rest = true; hadRest = true; }

      // `mut x: T` modifier is claimed by the book (00.1.4) but not implemented;
      // the canonical spelling is `x: Mut<T>` (spec 04-borrow). Without this
      // check `mut` parses as a parameter name and generates invalid C later.
      if (cur().type === TK.IDENT && cur().value === 'mut' && peek().type === TK.IDENT) {
        err('"mut" parameter modifier is not supported; use "x: Mut<T>" instead');
      }

      // Array destructuring param: [a, b, , c]
      if (cur().type === TK.LBRACK) {
        eat(TK.LBRACK);
        const pattern: (ArrayPatternElement | null)[] = [];
        while (cur().type !== TK.RBRACK) {
          if (cur().type === TK.COMMA) {
            pattern.push(null); // skip slot
          } else {
            const n = eat(TK.IDENT).value;
            pattern.push({ name: n });
          }
          if (cur().type !== TK.RBRACK) eat(TK.COMMA);
        }
        eat(TK.RBRACK);
        let typeAnn: TypeAnn | null = null;
        if (tryEat(TK.COLON)) typeAnn = parseTypeAnnotation();
        params.push({ name: '_arr', destructArr: pattern, typeAnn, rest: false, optional: false, defaultVal: null as Expression | null });
        if (cur().type !== TK.RPAREN) tryEat(TK.COMMA);
        continue;
      }

      const name = eat(TK.IDENT).value;
      let typeAnn: TypeAnn | null = null;
      let optional = false;
      if (cur().type === TK.QUEST) { eat(TK.QUEST); optional = true; }
      if (tryEat(TK.COLON)) typeAnn = parseTypeAnnotation();
      let defaultVal: Expression | null = null;
      if (tryEat(TK.EQ)) defaultVal = parseExpr();
      params.push({ name, typeAnn, rest, optional, defaultVal });
      if (cur().type !== TK.RPAREN) tryEat(TK.COMMA);
    }
    eat(TK.RPAREN);
    if (params.filter(p => p.rest).length > 1) err('only one rest parameter is allowed');
    // Check: default params must come at end (no required param after a default param)
    let hadDefault = false;
    for (const p of params) {
      if (p.defaultVal !== null) {
        hadDefault = true;
        if (!isSideEffectFree(p.defaultVal)) err('default parameter expression must be side-effect free');
      } else if (hadDefault && !p.rest) err('default parameter must be at end');
    }
    return params;
  }

  function parseClassDecl(decorators: Decorator[] = []) {
    eat(TK.IDENT, 'class');
    const name = eat(TK.IDENT).value;
    // Type parameters: class Foo<T>
    let classTypeParams: string[] = [];
    if (cur().type === TK.LT) {
      eat(TK.LT);
      while (cur().type !== TK.GT) {
        classTypeParams.push(eat(TK.IDENT).value);
        tryEat(TK.COMMA);
      }
      eat(TK.GT);
    }
    let superClass: string | null = null;
    if (cur().type === TK.IDENT && cur().value === 'extends') {
      eat(TK.IDENT); superClass = eat(TK.IDENT).value;
    }
    let implements_: ({ name: string; typeArgs: TypeAnn[] } | string)[] = [];
    if (cur().type === TK.IDENT && cur().value === 'implements') {
      eat(TK.IDENT);
      const _parseImpl = () => {
        const nm = eat(TK.IDENT).value;
        if (cur().type === TK.LT) {
          eat(TK.LT);
          const tArgs: TypeAnn[] = [];
          while (cur().type !== TK.GT) { tArgs.push(parseTypeAnnotation()); tryEat(TK.COMMA); }
          eat(TK.GT);
          return { name: nm, typeArgs: tArgs };
        }
        return nm;
      };
      implements_.push(_parseImpl());
      while (tryEat(TK.COMMA)) implements_.push(_parseImpl());
    }
    eat(TK.LBRACE);
    const members: ClassMember[] = [];
    while (cur().type !== TK.RBRACE) {
      const memberDecorators = parseDecorators();
      const modifiers: string[] = [];
      while (cur().type === TK.IDENT && ['public','private','protected','static','readonly','abstract','async','override','mut','move'].includes(cur().value)) {
        const mod = eat(TK.IDENT).value;
        if (mod === 'protected') err(`'protected' is not supported — there is no inheritance in TSClang`);
        if (mod === 'abstract') err(`'abstract' is not supported — there is no inheritance in TSClang`);
        if (mod === 'override') err(`'override' is not supported — there is no inheritance in TSClang`);
        modifiers.push(mod);
      }
      let generator = false;
      if (cur().type === TK.STAR) { eat(TK.STAR); generator = true; }

      let memberName = cur().type === TK.LBRACK
        ? (() => { eat(TK.LBRACK); const e = parseExpr(); eat(TK.RBRACK); return { computed: true, expr: e }; })()
        : eat(TK.IDENT).value;
      let isIterator = false;
      if (typeof memberName !== 'string' && memberName.computed &&
          memberName.expr?.kind === 'Member' && memberName.expr.object?.kind === 'Ident' &&
          memberName.expr.object.name === 'Symbol' && memberName.expr.prop === 'iterator') {
        isIterator = true;
        memberName = 'iter';
      }

      if (cur().type === TK.LPAREN || cur().type === TK.LT) {
        // Method
        let typeParams: string[] = [];
        if (cur().type === TK.LT) {
          eat(TK.LT);
          while (cur().type !== TK.GT) { typeParams.push(eat(TK.IDENT).value); tryEat(TK.COMMA); }
          eat(TK.GT);
        }
        const params = parseParams();
        let returnType: TypeAnn | null = null;
        if (tryEat(TK.COLON)) returnType = parseTypeAnnotation();
        let throwsTypes: TypeAnn[] = [];
        if (cur().type === TK.IDENT && cur().value === 'throws') {
          eat(TK.IDENT);
          if (cur().type !== TK.LBRACE && cur().type !== TK.SEMI) {
            throwsTypes.push(parseTypeAnnotation());
            while (cur().type === TK.PIPE) { eat(TK.PIPE); throwsTypes.push(parseTypeAnnotation()); }
            checkThrowsTypes(throwsTypes);
          }
        }
        let body: Block | null = null;
        if (cur().type === TK.LBRACE) body = parseBlock();
        else eatSemi();
        members.push({ kind: 'Method', name: memberName, modifiers, params, returnType, throwsTypes, body, generator, decorators: memberDecorators, isIterator });
      } else {
        // Field
        // `mut`/`move` are method-only modifiers (isMut/W009, isMoveMethod #385);
        // on a field they would be silently swallowed — reject at parse time.
        for (const mod of modifiers) {
          if (mod === 'mut') err(`'mut' is a method modifier — it cannot be applied to a field (mutable borrow is expressed via Mut<T>)`);
          if (mod === 'move') err(`'move' is a method modifier — it cannot be applied to a field (ownership transfer is expressed by move methods)`);
        }
        let typeAnn: TypeAnn | null = null, optional = false;
        if (cur().type === TK.QUEST) { eat(TK.QUEST); optional = true; }
        if (tryEat(TK.COLON)) typeAnn = parseTypeAnnotation();
        let init: Expression | null = null;
        if (tryEat(TK.EQ)) init = parseExpr();
        eatSemi();
        members.push({ kind: 'Field', name: memberName, modifiers, typeAnn, optional, init, decorators: memberDecorators });
      }
    }
    eat(TK.RBRACE);
    return { kind: 'ClassDecl', name, superClass, implements_, members, decorators, typeParams: classTypeParams };
  }

  function parseInterface() {
    eat(TK.IDENT, 'interface');
    const name = eat(TK.IDENT).value;
    let typeParams: string[] = [];
    if (cur().type === TK.LT) {
      eat(TK.LT);
      while (cur().type !== TK.GT) { typeParams.push(eat(TK.IDENT).value); tryEat(TK.COMMA); }
      eat(TK.GT);
    }
    let extends_: string[] = [];
    if (cur().type === TK.IDENT && cur().value === 'extends') {
      eat(TK.IDENT); extends_.push(eat(TK.IDENT).value);
      while (tryEat(TK.COMMA)) extends_.push(eat(TK.IDENT).value);
    }
    eat(TK.LBRACE);
    const members: (MethodSig | PropSig)[] = [];
    while (cur().type !== TK.RBRACE) {
      const mname = eat(TK.IDENT).value;
      let optional = false;
      if (cur().type === TK.QUEST) { eat(TK.QUEST); optional = true; }
      if (cur().type === TK.LPAREN) {
        const params = parseParams();
        eat(TK.COLON);
        const retType = parseTypeAnnotation();
        eatSemi();
        members.push({ kind: 'MethodSig', name: mname, params, returnType: retType, optional });
      } else {
        eat(TK.COLON);
        const typeAnn = parseTypeAnnotation();
        eatSemi();
        members.push({ kind: 'PropSig', name: mname, typeAnn, optional });
      }
    }
    eat(TK.RBRACE);
    return { kind: 'Interface', name, typeParams, extends_, members };
  }

  function parseEnum(): Enum {
    eat(TK.IDENT, 'enum');
    const name = eat(TK.IDENT).value;
    eat(TK.LBRACE);
    const members: { name: string; value: Expression | null }[] = [];
    while (cur().type !== TK.RBRACE) {
      const mname = eat(TK.IDENT).value;
      let value: Expression | null = null;
      if (tryEat(TK.EQ)) value = parseExpr();
      // TS rejects bigint enum members — mirror that with a clear message
      const valLit = value?.kind === 'Unary' && value.op === '-' ? value.expr : value;
      if (valLit?.kind === 'Literal' && valLit.litType === 'bigint') {
        err(`bigint literals are not allowed in enum members (in enum ${name})`);
      }
      members.push({ name: mname, value });
      tryEat(TK.COMMA);
    }
    eat(TK.RBRACE);
    return { kind: 'Enum', name, members };
  }

  function parseTypeAlias() {
    eat(TK.IDENT, 'type');
    const name = eat(TK.IDENT).value;
    let typeParams: string[] = [];
    if (cur().type === TK.LT) {
      eat(TK.LT);
      while (cur().type !== TK.GT) { typeParams.push(eat(TK.IDENT).value); tryEat(TK.COMMA); }
      eat(TK.GT);
    }
    // Underlying carrier annotation: type Num: u8 = 1 | 2
    let underlying: TypeAnn | null = null;
    if (cur().type === TK.COLON) {
      eat(TK.COLON);
      underlying = parseTypeSingle();
    }
    eat(TK.EQ);
    const typeAnn = parseTypeAnnotation();
    eatSemi();
    return { kind: 'TypeAlias', name, typeParams, underlying, typeAnn };
  }

  function parseReturn() {
    eat(TK.IDENT, 'return');
    let value: Expression | null = null;
    if (cur().type !== TK.SEMI && cur().type !== TK.RBRACE && !done()) value = parseExpr();
    eatSemi();
    return { kind: 'Return', value };
  }

  function parseIf(): Stmt {
    eat(TK.IDENT, 'if');
    eat(TK.LPAREN);
    const test = parseExpr();
    eat(TK.RPAREN);
    const consequent = parseStmtOrBlock();
    let alternate: Stmt | null = null;
    if (cur().type === TK.IDENT && cur().value === 'else') {
      eat(TK.IDENT);
      alternate = parseStmtOrBlock();
    }
    return { kind: 'If', test, consequent, alternate };
  }

  function parseStmtOrBlock(): Stmt {
    if (cur().type === TK.LBRACE) return parseBlock();
    return parseStmt();
  }

  function parseFor() {
    eat(TK.IDENT, 'for');
    const isAwait = cur().type === TK.IDENT && cur().value === 'await';
    if (isAwait) eat(TK.IDENT);
    eat(TK.LPAREN);

    // Detect for-of / for-in vs classic for
    const saved = pos;
    let forKind = 'classic';
    try {
      // Heuristic: scan for 'of' or 'in' before ')'
      let depth = 0, p = pos;
      while (p < tokens.length) {
        const tk = tokens[p];
        if (tk.type === TK.LPAREN) depth++;
        if (tk.type === TK.RPAREN && depth === 0) break;
        if (tk.type === TK.IDENT && (tk.value === 'of' || tk.value === 'in') && depth === 0) {
          forKind = tk.value === 'of' ? 'of' : 'in';
          break;
        }
        p++;
      }
    } catch {}

    if (forKind === 'of' || forKind === 'in') {
      // for (const x of expr) / for (let x of expr) / for (const [a,b] of expr)
      const varKind = cur().type === TK.IDENT && ['let','const','var'].includes(cur().value) ? eat(TK.IDENT).value : 'const';
      let binding;
      if (cur().type === TK.LBRACK) {
        binding = { kind: 'ArrayPattern', elems: parseArrayPattern() };
      } else if (cur().type === TK.LBRACE) {
        binding = { kind: 'ObjPattern', props: parseObjectPattern() };
      } else {
        const name = eat(TK.IDENT).value;
        let typeAnn: TypeAnn | null = null;
        if (tryEat(TK.COLON)) typeAnn = parseTypeAnnotation();
        binding = { kind: 'Ident', name, typeAnn };
      }
      eat(TK.IDENT, forKind);
      const iterable = parseExpr();
      eat(TK.RPAREN);
      const body = parseStmtOrBlock();
      return { kind: forKind === 'of' ? 'ForOf' : 'ForIn', varKind, binding, iterable, body, await: isAwait };
    }

    // Classic for
    let init: Stmt | null = null;
    if (cur().type !== TK.SEMI) {
      if (cur().type === TK.IDENT && ['let','const','var'].includes(cur().value)) {
        init = parseVarDecl(cur().value) as Stmt; // parseVarDecl eats the keyword itself
      } else {
        init = { kind: 'ExprStmt', expr: parseExpr() };
        eatSemi();
      }
    } else eatSemi();

    let test: Expression | null = null;
    if (cur().type !== TK.SEMI) test = parseExpr();
    eatSemi();

    let update: Expression | null = null;
    if (cur().type !== TK.RPAREN) update = parseExpr();
    eat(TK.RPAREN);

    const body = parseStmtOrBlock();
    return { kind: 'For', init, test, update, body };
  }

  function parseWhile() {
    eat(TK.IDENT, 'while');
    eat(TK.LPAREN);
    const test = parseExpr();
    eat(TK.RPAREN);
    const body = parseStmtOrBlock();
    return { kind: 'While', test, body };
  }

  function parseDoWhile() {
    eat(TK.IDENT, 'do');
    const body = parseStmtOrBlock();
    eat(TK.IDENT, 'while');
    eat(TK.LPAREN);
    const test = parseExpr();
    eat(TK.RPAREN);
    eatSemi();
    return { kind: 'DoWhile', test, body };
  }

  function parseThrow() {
    eat(TK.IDENT, 'throw');
    const value = parseExpr();
    eatSemi();
    return { kind: 'Throw', value };
  }

  function parseTryCatch() {
    eat(TK.IDENT, 'try');
    const body = parseBlock();
    const catches: CatchClause[] = [];
    while (cur().type === TK.IDENT && cur().value === 'catch') {
      eat(TK.IDENT);
      let param: string | null = null, typeAnn: TypeAnn | null = null;
      if (tryEat(TK.LPAREN)) {
        param = eat(TK.IDENT).value;
        if (tryEat(TK.COLON)) typeAnn = parseTypeAnnotation();
        eat(TK.RPAREN);
      }
      catches.push({ param, typeAnn: typeAnn ?? undefined, body: parseBlock() });
    }
    let finally_: Block | null = null;
    if (cur().type === TK.IDENT && cur().value === 'finally') {
      eat(TK.IDENT); finally_ = parseBlock();
    }
    return { kind: 'TryCatch', body, catches, finally: finally_ };
  }

  function parseSwitch() {
    const swTok = eat(TK.IDENT, 'switch');
    eat(TK.LPAREN);
    const discriminant = parseExpr();
    eat(TK.RPAREN);
    eat(TK.LBRACE);
    const cases: { test: Expression | null; body: Stmt[]; line: number }[] = [];
    while (cur().type !== TK.RBRACE) {
      if (cur().type === TK.IDENT && cur().value === 'case') {
        const caseTok = eat(TK.IDENT);
        const test = parseExpr();
        eat(TK.COLON);
        const stmts: Stmt[] = [];
        while (!(cur().type === TK.IDENT && (cur().value === 'case' || cur().value === 'default')) && cur().type !== TK.RBRACE) {
          stmts.push(parseStmt());
        }
        cases.push({ test, body: stmts, line: caseTok.line });
      } else if (cur().type === TK.IDENT && cur().value === 'default') {
        const defTok = eat(TK.IDENT); eat(TK.COLON);
        const stmts: Stmt[] = [];
        while (!(cur().type === TK.IDENT && cur().value === 'case') && cur().type !== TK.RBRACE) {
          stmts.push(parseStmt());
        }
        cases.push({ test: null, body: stmts, line: defTok.line });
      } else break;
    }
    eat(TK.RBRACE);
    return { kind: 'Switch', discriminant, cases, line: swTok.line, col: swTok.col };
  }

  function parseNative() {
    eat(TK.IDENT, 'native');
    // native(`...`) call-style with template literal
    if (cur().type === TK.LPAREN) {
      eat(TK.LPAREN);
      let node;
      if (cur().type === TK.TEMPLATE) {
        const tmpl = cur();
        pos++;
        node = { kind: 'Native', content: null as string | null, templateParts: tmpl.parts };
      } else {
        // Native content is C source verbatim: keep raw escape text (\n in
        // printf belongs to the C compiler, not to TSClang's JS decoding).
        const sTok = eat(TK.STRING);
        node = { kind: 'Native', content: sTok.raw ?? sTok.value };
      }
      eat(TK.RPAREN);
      eatSemi();
      return node;
    }
    // native `...` bare template literal
    if (cur().type === TK.TEMPLATE) {
      const tmpl = cur();
      pos++;
      eatSemi();
      return { kind: 'Native', content: null as string | null, templateParts: tmpl.parts };
    }
    // native "..." verbatim string
    const sTok = eat(TK.STRING);
    eatSemi();
    return { kind: 'Native', content: sTok.raw ?? sTok.value };
  }

  function parseUnsafe() {
    eat(TK.IDENT, 'unsafe');
    const body = parseBlock();
    return { kind: 'Unsafe', body };
  }

  function parseSpawn() {
    eat(TK.IDENT, 'spawn');
    // #403 call form: spawn(task(args)) — a background cooperative task.
    // Exactly one call of a plain function name; async/throws checks are the
    // codegen's to make (the parser knows nothing about fn signatures).
    if (cur().type === TK.LPAREN) {
      eat(TK.LPAREN);
      const call = parseExpr();
      eat(TK.RPAREN);
      if (call.kind !== 'Call' || !call.callee || call.callee.kind !== 'Ident') {
        err('spawn(...) expects a single function call — spawn(task(args))');
      }
      eatSemi();
      return { kind: 'Spawn', throwsTypes: [] as TypeAnn[], body: null, call: call as Call };
    }
    let throwsTypes: TypeAnn[] = [];
    if (cur().type === TK.IDENT && cur().value === 'throws') {
      eat(TK.IDENT);
      throwsTypes.push(parseTypeAnnotation());
      checkThrowsTypes(throwsTypes);
    }
    const body = parseBlock();
    eatSemi();
    return { kind: 'Spawn', throwsTypes, body };
  }

  function parseBlock(): Block {
    eat(TK.LBRACE);
    const stmts: Stmt[] = [];
    while (cur().type !== TK.RBRACE && !done()) {
        const s = parseStmt();
        if (s.kind === 'VarDecls') s.decls.forEach((d: Stmt) => stmts.push(d));
        else stmts.push(s);
      }
    eat(TK.RBRACE);
    return { kind: 'Block', body: stmts };
  }

  // -------------------------------------------------------------------------
  // Expressions (Pratt parser)
  // -------------------------------------------------------------------------
  function parseExpr(): Expression { return parseAssign(); }

  function parseAssign(): Expression {
    const left = parseTernary();
    const op = cur().value;
    const assignOps = [
      TK.EQ, TK.PLUSEQ, TK.MINUSEQ, TK.STAREQ, TK.STARSTAREQ, TK.SLASHEQ,
      TK.AMPEQ, TK.PIPEEQ, TK.PERCENTEQ, TK.CARETEQ,
      TK.LSHIFTEQ, TK.RSHIFTEQ, TK.RSHIFTUEQ,
      TK.AMP2EQ, TK.PIPE2EQ, TK.QUEST2EQ,
    ];
    if (assignOps.includes(cur().type) || (cur().type === TK.IDENT && cur().value === 'as')) {
      if (cur().type === TK.IDENT && cur().value === 'as') {
        eat(TK.IDENT);
        const castType = parseTypeAnnotation();
        return { kind: 'Cast', expr: left, castType };
      }
      const opTok = cur();
      pos++;
      const right = parseAssign();
      return { kind: 'Assign', op, left, right, line: opTok.line, col: opTok.col };
    }
    return left;
  }

  function parseTernary(): Expression {
    const cond = parseOr();
    if (cur().type === TK.QUEST) {
      eat(TK.QUEST);
      const yes = parseExpr();
      eat(TK.COLON);
      const no = parseExpr();
      return { kind: 'Ternary', cond, yes, no };
    }
    return cond;
  }

  const binaryLevels = [
    [[TK.QUEST2, TK.PIPE2], 'left'],  // ?? || (same precedence, mixing disallowed without parens)
    [[TK.AMP2],         'left'],  // &&
    [[TK.PIPE],         'left'],  // |
    [[TK.CARET],        'left'],  // ^
    [[TK.AMP],          'left'],  // &
    [[TK.EQEQ, TK.BANGEQ, TK.EQEQEQ, TK.BANGEQEQ], 'left'],
    [[TK.LT, TK.GT, TK.LTE, TK.GTE], 'left'],
    [[TK.LSHIFT, TK.RSHIFT, TK.RSHIFTU], 'left'],
    [[TK.PLUS, TK.MINUS], 'left'],
    [[TK.STAR, TK.SLASH, TK.PERCENT], 'left'],
  ];

  function parseBinary(level: number): Expression {
    if (level >= binaryLevels.length) return parsePow();
    const [ops] = binaryLevels[level];
    let left: Expression = parseBinary(level + 1);
    while (ops.includes(cur().type) ||
           (cur().type === TK.IDENT && (cur().value === 'instanceof' || cur().value === 'in') && level === 6)) {
      const op = cur().value;
      const isNullish = op === '??';
      const isLogic = op === '||' || op === '&&';
      if (isNullish || isLogic) {
        const checkMixed = (node: Expression) => {
          if (node.kind !== 'Binary') return;
          if (node._paren) return;
          const nodeIsNullish = node.op === '??';
          const nodeIsLogic = node.op === '||' || node.op === '&&';
          if ((isNullish && nodeIsLogic) || (isLogic && nodeIsNullish)) {
            err(`"||" and "??" require parentheses when mixed`);
          }
        };
        checkMixed(left);
      }
      pos++;
      const right = parseBinary(level + 1);
      left = { kind: 'Binary', op, left, right };
      if (isNullish || isLogic) {
        const checkMixedRight = (node: Expression) => {
          if (node.kind !== 'Binary') return;
          if (node._paren) return;
          const nodeIsNullish = node.op === '??';
          const nodeIsLogic = node.op === '||' || node.op === '&&';
          if ((isNullish && nodeIsLogic) || (isLogic && nodeIsNullish)) {
            err(`"||" and "??" require parentheses when mixed`);
          }
        };
        checkMixedRight(right);
      }
    }
    return left;
  }

  // ** is right-associative, higher precedence than unary... actually lower than unary in JS
  // x ** y === x ** y, -x ** y is a SyntaxError in JS but we allow it as -(x**y)
  function parsePow(): Expression {
    const base = parseUnary();
    if (cur().type === TK.STARSTAR) {
      pos++;
      const exp: Expression = parsePow(); // right-associative
      return { kind: 'Binary', op: '**', left: base, right: exp };
    }
    return base;
  }

  function parseOr(): Expression { return parseBinary(0); }

  function parseUnary(): Expression {
    if (cur().type === TK.BANG)  { pos++; return { kind: 'Unary', op: '!',     expr: parseUnary() }; }
    if (cur().type === TK.PLUS)  { pos++; return { kind: 'Unary', op: '+',     expr: parseUnary() }; }
    if (cur().type === TK.MINUS) { pos++; return { kind: 'Unary', op: '-',     expr: parseUnary() }; }
    if (cur().type === TK.TILDE) { pos++; return { kind: 'Unary', op: '~',     expr: parseUnary() }; }
    if (cur().type === TK.PLUS2) { pos++; return { kind: 'Unary', op: '++pre', expr: parseUnary() }; }
    if (cur().type === TK.MINUS2){ pos++; return { kind: 'Unary', op: '--pre', expr: parseUnary() }; }
    if (cur().type === TK.AMP)   { pos++; return { kind: 'Unary', op: '&',     expr: parseUnary() }; }
    if (cur().type === TK.STAR)  { pos++; return { kind: 'Unary', op: '*',     expr: parseUnary() }; }
    if (cur().type === TK.IDENT && cur().value === 'typeof')  { pos++; return { kind: 'Typeof',  expr: parseUnary() }; }
    if (cur().type === TK.IDENT && cur().value === 'await')   { pos++; return { kind: 'Await',   expr: parseUnary() }; }
    if (cur().type === TK.IDENT && cur().value === 'yield') {
      pos++;
      const delegate = tryEat(TK.STAR) !== null;
      const value: Expression | null = (cur().type !== TK.SEMI && cur().type !== TK.RBRACE && !done()) ? parseExpr() : null;
      return { kind: 'Yield', delegate, value };
    }
    if (cur().type === TK.IDENT && cur().value === 'drop') { pos++; return { kind: 'Drop', expr: parseUnary() }; }
    if (cur().type === TK.IDENT && cur().value === 'new')  return parseNew();
    return parsePostfix();
  }

  function parseNew() {
    const newTok = eat(TK.IDENT, 'new');
    let name = eat(TK.IDENT).value;
    let typeArgs: TypeAnn[] = [];
    if (cur().type === TK.LT) {
      eat(TK.LT);
      while (cur().type !== TK.GT) { typeArgs.push(parseTypeAnnotation()); tryEat(TK.COMMA); }
      eat(TK.GT);
    }
    let args: Argument[] = [];
    let arraySize: Expression | null = null;
    if (cur().type === TK.LBRACK) {
      eat(TK.LBRACK);
      arraySize = parseExpr();
      eat(TK.RBRACK);
    } else if (cur().type === TK.LPAREN) {
      eat(TK.LPAREN);
      while (cur().type !== TK.RPAREN) {
        if (cur().type === TK.SPREAD) { eat(TK.SPREAD); args.push({ spread: true, expr: parseExpr() }); }
        else args.push({ spread: false, expr: parseExpr() });
        tryEat(TK.COMMA);
      }
      eat(TK.RPAREN);
    }
    let result: Expression = { kind: 'New', name, typeArgs, args, arraySize, line: newTok.line, col: newTok.col };
    while (true) {
      if (cur().type === TK.DOT) {
        eat(TK.DOT);
        const propTok = eat(TK.IDENT);
        result = { kind: 'Member', object: result, prop: propTok.value, line: propTok.line, col: propTok.col, endCol: propTok.endCol };
      } else if (cur().type === TK.LPAREN) {
        const callTok = cur();
        const callArgs = parseCallArgs();
        result = { kind: 'Call', callee: result, args: callArgs, line: callTok.line, col: callTok.col };
      } else if (cur().type === TK.LBRACK) {
        eat(TK.LBRACK);
        if (cur().type === TK.DOTDOT) {
          eat(TK.DOTDOT);
          const end = cur().type !== TK.RBRACK ? parseExpr() : null;
          eat(TK.RBRACK);
          result = { kind: 'RangeIndex', object: result, start: null, end };
        } else {
          const startExpr = parseExpr();
          if (cur().type === TK.DOTDOT) {
            eat(TK.DOTDOT);
            const end = cur().type !== TK.RBRACK ? parseExpr() : null;
            eat(TK.RBRACK);
            result = { kind: 'RangeIndex', object: result, start: startExpr, end };
          } else {
            eat(TK.RBRACK);
            result = { kind: 'Index', object: result, index: startExpr };
          }
        }
      } else if (cur().type === TK.LT && isGenericCall()) {
        const callTok2 = cur();
        eat(TK.LT);
        const typeArgs2: TypeAnn[] = [];
        while (cur().type !== TK.GT) { typeArgs2.push(parseTypeAnnotation()); tryEat(TK.COMMA); }
        eat(TK.GT);
        const callArgs2 = parseCallArgs();
        result = { kind: 'Call', callee: result, typeArgs: typeArgs2, args: callArgs2, line: callTok2.line, col: callTok2.col };
      } else break;
    }
    return result;
  }

  function parsePostfix(): Expression {
    let expr: Expression = parsePrimary();
    while (true) {
      if (cur().type === TK.DOT) {
        eat(TK.DOT);
        const propTok = eat(TK.IDENT);
        expr = { kind: 'Member', object: expr, prop: propTok.value, line: propTok.line, col: propTok.col, endCol: propTok.endCol };
      } else if (cur().type === TK.QUESTDOT) {
        eat(TK.QUESTDOT);
        const prop = eat(TK.IDENT).value;
        expr = { kind: 'OptChain', object: expr, prop };
      } else if (cur().type === TK.LBRACK) {
        eat(TK.LBRACK);
        // Range slice: [..], [start..], [..end], [start..end]
        if (cur().type === TK.DOTDOT) {
          eat(TK.DOTDOT);
          const end = cur().type !== TK.RBRACK ? parseExpr() : null;
          eat(TK.RBRACK);
          expr = { kind: 'RangeIndex', object: expr, start: null, end };
        } else {
          const startExpr = parseExpr();
          if (cur().type === TK.DOTDOT) {
            eat(TK.DOTDOT);
            const end = cur().type !== TK.RBRACK ? parseExpr() : null;
            eat(TK.RBRACK);
            expr = { kind: 'RangeIndex', object: expr, start: startExpr, end };
          } else {
            eat(TK.RBRACK);
            expr = { kind: 'Index', object: expr, index: startExpr };
          }
        }
      } else if (cur().type === TK.LPAREN) {
        const callTok = cur();
        const args = parseCallArgs();
        expr = { kind: 'Call', callee: expr, args, line: callTok.line, col: callTok.col };
      } else if (cur().type === TK.LT && isGenericCall()) {
        // generic call: fn<T>(args)
        const callTok2 = cur();
        eat(TK.LT);
        const typeArgs: TypeAnn[] = [];
        while (cur().type !== TK.GT) { typeArgs.push(parseTypeAnnotation()); tryEat(TK.COMMA); }
        eat(TK.GT);
        const args = parseCallArgs();
        expr = { kind: 'Call', callee: expr, typeArgs, args, line: callTok2.line, col: callTok2.col };
      } else if (cur().type === TK.BANG && peek().type !== TK.EQ) {
        // x! — non-null assertion / error propagation
        eat(TK.BANG);
        expr = { kind: 'NonNull', expr };
      } else if (cur().type === TK.QUEST) {
        const prev = tokens[pos - 1];
        const next = peek();
        const isTight = prev && prev.line === cur().line && prev.endCol === cur().col;
        const isClosed = next && [TK.SEMI, TK.RPAREN, TK.RBRACK, TK.COMMA, TK.EOF].includes(next.type);
        if (isTight || isClosed) {
          eat(TK.QUEST);
          expr = { kind: 'Propagate', expr };
        } else {
          break;
        }
      } else if (cur().type === TK.PLUS2) {
        eat(TK.PLUS2); expr = { kind: 'Unary', op: '++post', expr };
      } else if (cur().type === TK.MINUS2) {
        eat(TK.MINUS2); expr = { kind: 'Unary', op: '--post', expr };
      } else break;
    }
    return expr;
  }

  function isGenericCall() {
    // Heuristic: <IDENT> followed by ( is likely a generic call
    const saved = pos;
    try {
      pos++; // eat <
      let depth = 1;
      let braceDepth = 0;
      while (pos < tokens.length && depth > 0) {
        if (tokens[pos].type === TK.LBRACE) braceDepth++;
        else if (tokens[pos].type === TK.RBRACE) braceDepth--;
        else if (tokens[pos].type === TK.LT) depth++;
        else if (tokens[pos].type === TK.GT) depth--;
        else if ((tokens[pos].type === TK.SEMI || tokens[pos].type === TK.EOF) && braceDepth === 0) { pos = saved; return false; }
        pos++;
      }
      const ok = tokens[pos] && tokens[pos].type === TK.LPAREN;
      pos = saved;
      return ok;
    } catch { pos = saved; return false; }
  }

  function parseCallArgs() {
    eat(TK.LPAREN);
    const args: Argument[] = [];
    while (cur().type !== TK.RPAREN) {
      if (cur().type === TK.SPREAD) { eat(TK.SPREAD); args.push({ spread: true, expr: parseExpr() }); }
      else args.push({ spread: false, expr: parseExpr() });
      if (cur().type !== TK.RPAREN) tryEat(TK.COMMA);
    }
    eat(TK.RPAREN);
    return args;
  }

  function parseMatchPattern(): MatchPattern {
    // Parse a single (possibly OR-combined) match pattern
    const parseSinglePattern = (): MatchPattern => {
      const t = cur();
      // Wildcard
      if (t.type === TK.IDENT && t.value === '_') { pos++; return { kind: 'MatchWild' }; }
      // Null
      if (t.type === TK.NULL) { pos++; return { kind: 'MatchNull' }; }
      // Array/tuple destructuring [p1, p2, ...]
      if (t.type === TK.LBRACK) {
        eat(TK.LBRACK);
        const elements: MatchPattern[] = [];
        while (cur().type !== TK.RBRACK) {
          elements.push(parseSinglePattern());
          tryEat(TK.COMMA);
        }
        eat(TK.RBRACK);
        return { kind: 'MatchTuple', elements };
      }
      // Negative number literal
      if (t.type === TK.MINUS && peek().type === TK.BIGINT) {
        err('bigint literals are not supported in match patterns; match on an i64/u64 variable with if instead');
      }
      if (t.type === TK.BIGINT) {
        err('bigint literals are not supported in match patterns; match on an i64/u64 variable with if instead');
      }
      if (t.type === TK.MINUS && peek().type === TK.NUMBER) {
        eat(TK.MINUS);
        const numTok = eat(TK.NUMBER);
        const lo = '-' + numTok.value;
        if (cur().type === TK.DOTDOT) {
          eat(TK.DOTDOT);
          const hiNeg = cur().type === TK.MINUS ? (eat(TK.MINUS), true) : false;
          const hi = (hiNeg ? '-' : '') + eat(TK.NUMBER).value;
          return { kind: 'MatchRange', lo, hi };
        }
        return { kind: 'MatchLit', value: lo, litType: 'number' };
      }
      // Number literal (possibly range)
      if (t.type === TK.NUMBER) {
        const lo = eat(TK.NUMBER).value;
        if (cur().type === TK.DOTDOT) {
          eat(TK.DOTDOT);
          const hiNeg = cur().type === TK.MINUS ? (eat(TK.MINUS), true) : false;
          const hi = (hiNeg ? '-' : '') + eat(TK.NUMBER).value;
          return { kind: 'MatchRange', lo, hi };
        }
        return { kind: 'MatchLit', value: lo, litType: 'number' };
      }
      // String literal
      if (t.type === TK.STRING) {
        pos++;
        return { kind: 'MatchLit', value: t.value, litType: 'string' };
      }
      // Bool literal
      if (t.type === TK.BOOL) {
        pos++;
        return { kind: 'MatchLit', value: t.value, litType: 'bool' };
      }
      // Object literal pattern: { key: "lit", field1, field2 }
      if (t.type === TK.LBRACE) {
        eat(TK.LBRACE);
        const discriminators: MatchObjLitDiscriminator[] = [];
        const fields: string[] = [];
        while (cur().type !== TK.RBRACE) {
          const key = eat(TK.IDENT).value;
          if (cur().type === TK.COLON) {
            eat(TK.COLON);
            if (cur().type === TK.STRING) {
              discriminators.push({ key, value: eat(TK.STRING).value, litType: 'string' });
            } else if (cur().type === TK.NUMBER) {
              discriminators.push({ key, value: eat(TK.NUMBER).value, litType: 'number' });
            } else {
              err(`Object match pattern: expected string or number literal after '${key}:'`);
            }
          } else {
            fields.push(key);
          }
          tryEat(TK.COMMA);
        }
        eat(TK.RBRACE);
        return { kind: 'MatchObjLit', discriminators, fields };
      }
      // Identifier: wildcard _, enum case Foo.Bar, class pattern ClassName { f1, f2 }
      if (t.type === TK.IDENT) {
        const name = eat(TK.IDENT).value;
        if (cur().type === TK.DOT) {
          eat(TK.DOT);
          const member = eat(TK.IDENT).value;
          return { kind: 'MatchEnum', enumName: name, caseName: member, path: `${name}.${member}` };
        }
        // Class/struct destructuring pattern: ClassName { field1, field2 }
        if (cur().type === TK.LBRACE) {
          eat(TK.LBRACE);
          const fields: string[] = [];
          while (cur().type !== TK.RBRACE) {
            fields.push(eat(TK.IDENT).value);
            tryEat(TK.COMMA);
          }
          eat(TK.RBRACE);
          return { kind: 'MatchClass', className: name, fields };
        }
        return { kind: 'MatchIdent', name };
      }
      err(`Unexpected token in match pattern: ${t.type} "${t.value}"`);
    };

    // Collect OR-joined patterns
    const first = parseSinglePattern();
    if (cur().type !== TK.PIPE) return first;
    const patterns = [first];
    while (cur().type === TK.PIPE) {
      eat(TK.PIPE);
      patterns.push(parseSinglePattern());
    }
    return { kind: 'MatchOr', patterns };
  }

  function parseMatch(): Expression {
    eat(TK.IDENT); // eat 'match'
    let discriminant;
    let hasParens = false;
    if (cur().type === TK.LPAREN) {
      hasParens = true;
      eat(TK.LPAREN);
      discriminant = parseExpr();
      eat(TK.RPAREN);
    } else {
      discriminant = parsePrimary();
    }
    eat(TK.LBRACE);
    const cases: { pattern: MatchPattern; body: Expression }[] = [];
    while (cur().type !== TK.RBRACE) {
      const pattern = parseMatchPattern();
      eat(TK.ARROW);
      const body = parseExpr();
      tryEat(TK.COMMA);
      cases.push({ pattern, body });
    }
    eat(TK.RBRACE);
    return { kind: 'Match', discriminant, cases, hasParens };
  }

  function isCaptureListStart() {
    const saved = pos;
    try {
      pos++; // skip [
      if (cur().type !== TK.IDENT) { pos = saved; return false; }
      pos++; // skip ident
      if (cur().type !== TK.COLON) { pos = saved; return false; }
      pos = saved;
      return true;
    } catch { pos = saved; return false; }
  }

  function parseCaptureList() {
    eat(TK.LBRACK);
    const captures: { name: string; typeAnn: TypeAnn }[] = [];
    while (cur().type !== TK.RBRACK) {
      const name = eat(TK.IDENT).value;
      eat(TK.COLON);
      const typeAnn = parseTypeAnnotation();
      captures.push({ name, typeAnn });
      if (cur().type !== TK.RBRACK) eat(TK.COMMA);
    }
    eat(TK.RBRACK);
    return captures;
  }

  function parseParenOrArrowWithCaptures(captures: { name: string; typeAnn: TypeAnn }[]): Expression {
    const savedPos = pos;
    try {
      eat(TK.LPAREN);
      const params: Param[] = [];
      while (cur().type !== TK.RPAREN) {
        let rest = false;
        if (cur().type === TK.SPREAD) { eat(TK.SPREAD); rest = true; }
        const name = eat(TK.IDENT).value;
        let typeAnn: TypeAnn | null = null, optional = false;
        if (cur().type === TK.QUEST) { eat(TK.QUEST); optional = true; }
        if (tryEat(TK.COLON)) typeAnn = parseTypeAnnotation();
        let defaultVal: Expression | null = null;
        if (tryEat(TK.EQ)) defaultVal = parseExpr();
        params.push({ name, typeAnn, rest, optional, defaultVal });
        if (cur().type !== TK.RPAREN) eat(TK.COMMA);
      }
      eat(TK.RPAREN);
      let retType: TypeAnn | null = null;
      if (tryEat(TK.COLON)) retType = parseTypeAnnotation();
      if (cur().type === TK.ARROW) {
        eat(TK.ARROW);
        const body = cur().type === TK.LBRACE ? parseBlock() : parseExpr();
        return { kind: 'Arrow', captures, params, returnType: retType, body };
      }
      pos = savedPos;
    } catch { pos = savedPos; }
    err('Expected arrow function after capture list');
  }

  function parsePrimary(): Expression {
    const t = cur();

    // Match expression
    if (t.type === TK.IDENT && t.value === 'match') return parseMatch();

    // Literals
    if (t.type === TK.NUMBER) { pos++; return { kind: 'Literal', litType: 'number', value: t.value, line: t.line, col: t.col, endCol: t.endCol }; }
    if (t.type === TK.BIGINT) { pos++; return { kind: 'Literal', litType: 'bigint', value: t.value, line: t.line, col: t.col, endCol: t.endCol }; }
    if (t.type === TK.STRING) { pos++; return { kind: 'Literal', litType: 'string', value: t.value, line: t.line, col: t.col, endCol: t.endCol }; }
    if (t.type === TK.SQUOTE)  { pos++; return { kind: 'Literal', litType: 'char',   value: t.value, line: t.line, col: t.col, endCol: t.endCol }; }
    if (t.type === TK.BOOL)   { pos++; return { kind: 'Literal', litType: 'bool',   value: t.value, line: t.line, col: t.col, endCol: t.endCol }; }
    if (t.type === TK.NULL)   { pos++; return { kind: 'Literal', litType: 'null',   value: 'null',  line: t.line, col: t.col, endCol: t.endCol }; }
    // Special numeric values: NaN, Infinity (not keywords, but recognized as literals)
    if (t.type === TK.IDENT && t.value === 'NaN') { pos++; return { kind: 'Literal', litType: 'number', value: 'NaN', line: t.line, col: t.col, endCol: t.endCol }; }
    if (t.type === TK.IDENT && t.value === 'Infinity') { pos++; return { kind: 'Literal', litType: 'number', value: 'Infinity', line: t.line, col: t.col, endCol: t.endCol }; }
    if (t.type === TK.TEMPLATE) {
      pos++;
      return { kind: 'TemplateLit', parts: t.parts ?? [], line: t.line, col: t.col };
    }

    // Grouped / arrow function
    if (t.type === TK.LPAREN) return parseParenOrArrow();

    // Capture list + arrow: [name: Type](params) => body
    if (t.type === TK.LBRACK && isCaptureListStart()) {
      const captures = parseCaptureList();
      if (cur().type === TK.LPAREN) {
        return parseParenOrArrowWithCaptures(captures);
      }
      if (cur().type === TK.IDENT && peek().type === TK.ARROW) {
        const name = eat(TK.IDENT).value;
        eat(TK.ARROW);
        const body = cur().type === TK.LBRACE ? parseBlock() : parseExpr();
        return { kind: 'Arrow', captures, params: [{ name, typeAnn: null, rest: false, optional: false, defaultVal: null as Expression | null }], body };
      }
      err('Expected function parameters after capture list');
    }

    // Array literal
    if (t.type === TK.LBRACK) {
      eat(TK.LBRACK);
      const elems: { expr: Expression; spread?: boolean }[] = [];
      while (cur().type !== TK.RBRACK) {
        if (cur().type === TK.SPREAD) { eat(TK.SPREAD); elems.push({ spread: true, expr: parseExpr() }); }
        else elems.push({ spread: false, expr: parseExpr() });
        tryEat(TK.COMMA);
      }
      eat(TK.RBRACK);
      return { kind: 'ArrayLit', elems };
    }

    // Object literal
    if (t.type === TK.LBRACE) {
      eat(TK.LBRACE);
      const props: ObjLitProp[] = [];
      while (cur().type !== TK.RBRACE) {
        if (cur().type === TK.SPREAD) {
          eat(TK.SPREAD);
          props.push({ spread: true, expr: parseExpr() });
        } else if (cur().type === TK.LBRACK) {
          eat(TK.LBRACK);
          const key = parseExpr();
          eat(TK.RBRACK);
          eat(TK.COLON);
          props.push({ computed: true, key, value: parseExpr() });
        } else {
          // Allow string literal keys: { "key": val }
          const isStringKey = cur().type === TK.STRING;
          const keyTok = isStringKey ? eat(TK.STRING) : eat(TK.IDENT);
          const key = keyTok.value;
          if (tryEat(TK.COLON)) props.push({ key, value: parseExpr(), isStringKey });
          else props.push({ key, value: { kind: 'Ident', name: key } }); // shorthand
        }
        tryEat(TK.COMMA);
      }
      eat(TK.RBRACE);
      return { kind: 'ObjLit', props };
    }

    // spawn { ... } / spawn throws T { ... } used as expression
    if (t.type === TK.IDENT && t.value === 'spawn') {
      eat(TK.IDENT, 'spawn');
      let throwsTypes2: TypeAnn[] = [];
      if (cur().type === TK.IDENT && cur().value === 'throws') {
        eat(TK.IDENT);
        throwsTypes2.push(parseTypeAnnotation());
        checkThrowsTypes(throwsTypes2);
      }
      const spawnBody = parseBlock();
      return { kind: 'Spawn', throwsTypes: throwsTypes2, body: spawnBody };
    }

    // Function expression: function(...)  or  function name(...)
    if (t.type === TK.IDENT && t.value === 'function') {
      pos++;
      const exprFnName = (cur().type === TK.IDENT) ? eat(TK.IDENT).value : null;
      const exprParams = parseParams();
      let exprRetType: TypeAnn | null = null;
      if (tryEat(TK.COLON)) exprRetType = parseTypeAnnotation();
      const exprBody = parseBlock();
      return { kind: 'FuncExpr', name: exprFnName, params: exprParams, returnType: exprRetType, body: exprBody };
    }

    // Identifier
    if (t.type === TK.IDENT) {
      pos++;
      // Arrow function: x => ...
      if (cur().type === TK.ARROW) {
        eat(TK.ARROW);
        const body = cur().type === TK.LBRACE ? parseBlock() : parseExpr();
        return { kind: 'Arrow', params: [{ name: t.value, typeAnn: null, rest: false, optional: false, defaultVal: null as Expression | null }], body };
      }
      return { kind: 'Ident', name: t.value, line: t.line, col: t.col, endCol: t.endCol };
    }

    err(`Unexpected token: ${t.type} "${t.value}"`);
  }

  function parseParenOrArrow(): Expression {
    // Could be (expr), (a, b) => ..., or (a: T) => ...
    const savedPos = pos;
    try {
      eat(TK.LPAREN);
      const params: Param[] = [];
      while (cur().type !== TK.RPAREN) {
        let rest = false;
        if (cur().type === TK.SPREAD) { eat(TK.SPREAD); rest = true; }
        const name = eat(TK.IDENT).value;
        let typeAnn: TypeAnn | null = null, optional = false;
        if (cur().type === TK.QUEST) { eat(TK.QUEST); optional = true; }
        if (tryEat(TK.COLON)) typeAnn = parseTypeAnnotation();
        let defaultVal: Expression | null = null;
        if (tryEat(TK.EQ)) defaultVal = parseExpr();
        params.push({ name, typeAnn, rest, optional, defaultVal });
        if (cur().type !== TK.RPAREN) eat(TK.COMMA);
      }
      eat(TK.RPAREN);
      let retType: TypeAnn | null = null;
      if (tryEat(TK.COLON)) retType = parseTypeAnnotation();
      if (cur().type === TK.ARROW) {
        eat(TK.ARROW);
        const body = cur().type === TK.LBRACE ? parseBlock() : parseExpr();
        return { kind: 'Arrow', params, returnType: retType, body };
      }
      // Not an arrow — restore and parse as grouped expr
      pos = savedPos;
    } catch { pos = savedPos; }

    eat(TK.LPAREN);
    const expr = parseExpr();
    eat(TK.RPAREN);
    if (expr.kind === 'Binary') expr._paren = true;
    return expr;
  }

  const ast = parseProgram();
  return { ast, errors };
}
