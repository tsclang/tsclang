// OutputBuffer — encapsulates C output accumulation.
// Extracted from Context to reduce god-object coupling.

export class OutputBuffer {
  includes: Set<string>;
  typedefs: string[];
  // #298 s1: tentative forward declarations of promoted static globals —
  // emitted between typedefs and lambdas so closure bodies (compiled before
  // the topLevel globals section) can reference the globals directly
  fwdDecls: string[];
  topLevel: string[];
  mainStmts: string[];
  lambdaLines: string[];
  // Emitted after topLevel (after all user functions): bodies of helpers that
  // call user functions by name (plain-fn env adapters)
  lateLines: string[];
  _inTypedefBlock: boolean;
  _lastAddedToTypedefs: boolean;

  constructor(initialInclude?: string) {
    this.includes = new Set(initialInclude ? [initialInclude] : []);
    this.typedefs = [];
    this.fwdDecls = [];
    this.topLevel = [];
    this.mainStmts = [];
    this.lambdaLines = [];
    this.lateLines = [];
    this._inTypedefBlock = false;
    this._lastAddedToTypedefs = false;
  }

  addFwd(line: string): void {
    if (!this.fwdDecls.includes(line)) this.fwdDecls.push(line);
  }

  addTop(line: string): void {
    if (this._inTypedefBlock) {
      this.typedefs.push(line);
      if (line.startsWith('}')) this._inTypedefBlock = false;
      return;
    }

    if (line.startsWith('typedef ') || line.startsWith('typedef\t') || line.startsWith('struct ')) {
      // #462: opt_T typedefs come from 9 emission sites with no shared gate;
      // two declarations of the same optional type (`x?: T` plus `y: T | null`)
      // pushed identical lines, and each anonymous struct declares a distinct
      // type, so C11 rejects the redefinition (conflicting types). Identical
      // has_value-box lines are safe to collapse; named-tag typedefs are left
      // alone — their redefinition is legal C11.
      if (line.startsWith('typedef struct { bool has_value;') && this.typedefs.includes(line)) return;
      this.typedefs.push(line);
      this._lastAddedToTypedefs = true;
      // A complete declaration (ends in ';') does not open a multi-line
      // block: a self-referential forward typedef (`typedef struct Tree_i32
      // Tree_i32;`) must not swallow the following top-level definitions —
      // #386 hit this with X_free landing in the typedefs section, above the
      // array free macro it references (uncompilable C: the macro is defined
      // in the fwd section, which renders after typedefs).
      if (!line.includes('}') && !line.includes(';')) this._inTypedefBlock = true;
    } else if (this._lastAddedToTypedefs && (line.startsWith('static const ') || line === '')) {
      if (line !== '') this.typedefs.push(line);
    } else {
      this._lastAddedToTypedefs = false;
      this.topLevel.push(line);
    }
  }

  // Push a declaration into the typedefs section, bypassing addTop's
  // prefix routing. For lines that must land among the type declarations
  // (e.g. TSC_CHANNEL_DEF(T, T) instantiations) though they do not start
  // with `typedef`/`struct`.
  addTypeDecl(line: string): void {
    this.typedefs.push(line);
    this._lastAddedToTypedefs = true;
  }

  addLambda(line: string): void {
    this.lambdaLines.push(line);
  }

  addLate(line: string): void {
    this.lateLines.push(line);
  }
}
