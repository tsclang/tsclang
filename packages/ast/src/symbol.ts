// Symbol info type definitions for TSClang compiler
//
// SymbolInfo is stored in ScopeManager's scope Maps.
// A single Map holds variable symbols, function symbols, type aliases,
// namespace refs, and macro stubs — hence the union type.

export interface SymbolInfo {
  // Type information
  ctype?: string;
  cType?: string;
  varKind?: 'let' | 'const' | 'var';

  // Function symbols
  funcName?: string;
  funcPtr?: boolean;
  params?: any[];
  isRefParam?: boolean;
  isMutParam?: boolean;

  // Ownership
  isArc?: boolean;
  // #298 s1: top-level var promoted to a file-scope static global — closures
  // reference it directly (no env snapshot capture)
  _promotedGlobal?: boolean;
  // #298 s3: promoted via the top-level `var` loop-binding pre-pass (single
  // module-scope binding — every closure sees the final value, TS var)
  _loopVarGlobal?: boolean;
  // #298 s4: C identifier of the env pointer this cell/field is reached
  // through ('env' fn param or a '_blk_envN' block local). Only meaningful
  // together with _closureEnvVar.
  _closureEnvLocal?: string;
  // #298 s4: field hops from the current fn's env param to the env holding
  // the cell ('_outer', '_outer->_outer', ...). Only meaningful together
  // with _outerCell.
  _cellPath?: string;
  isWeak?: boolean;
  isClosure?: boolean;
  isStruct?: boolean;
  isEnum?: boolean;
  isPool?: boolean;
  isHeap?: boolean;
  _isHeap?: boolean;
  _isPool?: boolean;
  _moved?: boolean;
  _movedFields?: string[];
  _movedLine?: number;
  _movedSourceNode?: unknown;
  // #435: catch param and its alias chain — `catch (e) { const t = e; ... }`.
  // The bound error is a borrow of the Result slot's payload (or the TscError
  // base union-ternary); aliases do NOT take ownership, so no cleanup is
  // registered for them and the flag propagates through further aliases.
  _catchBorrow?: boolean;
  _refBorrowCount?: number;
  // #456: `_mutBorrowedBy` (the borrower id string, set by the vardecl /
  // call-site Mut paths, cleared on scope exit / after the call statement)
  // rides on the index signature below; the vestigial `_mutBorrowed`
  // boolean is gone — nothing ever set it.
  _mutQuarantined?: boolean;
  _quarantinedBy?: string | null;

  // Namespace
  _isNamespace?: boolean;
  _namespaceExports?: Record<string, any>;

  // Type alias
  _isTypeAlias?: boolean;

  // Generator state
  _isGenState?: boolean;
  _gi?: unknown;
  _genArgs?: unknown[];

  // Misc
  _suppressVoidWarning?: boolean;
  _isLibcFunc?: boolean;
  _isLibcVariadic?: boolean;
  _isStackMacro?: string;
  _isAvrObj?: boolean;
  _avrName?: string;
  _isVtable?: boolean;
  _isFsNamespace?: boolean;
  _isKeysNamespace?: boolean;
  _isNetNamespace?: boolean;

  // Codegen adds many dynamic properties (throws, channels, async, etc.)
  [key: string]: any;
}
