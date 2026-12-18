// Compilation pipeline: TSC source → C string
// Extracted from src/index.ts for reuse by test runner and other tools.

import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'fs';
import { basename, extname, dirname, join, resolve } from 'path';
import { PACKAGE_FILE, PACKAGES_DIR } from '@tsclang/shared';
import { createHash } from 'crypto';
import { createRequire } from 'module';
import { homedir } from 'os';
import { lex } from './lexer.js';
import { parse } from './parser.js';
import { codegen } from './codegen.js';
import { checkSemantics } from './semantics.js';
import { renameUnicodeIdents } from './rename-unicode.js';
import type { SymbolInfo } from '@tsclang/ast';
import { optimize } from './optimizer.js';
import { STDLIB_MODULES } from './stdlib-registry.js';

const CACHE_DIR = process.env.TSCLANG_CACHE_DIR || join(homedir(), '.tsclang', 'cache');

// The cache is global (~/.tsclang/cache), shared across tsclang upgrades.
// The compiler version pins every key: entries written by an older version
// must not be reused after an update — the key changes, the entry is simply
// never hit again (#249). Resolved from package.json so src (tsx) and dist
// agree on the same version.
export const COMPILER_VERSION: string = (() => {
  try {
    return createRequire(import.meta.url)('../../package.json').version as string;
  } catch {
    return '0.0.0-unknown';
  }
})();

// ---------------------------------------------------------------------------
// Type definitions
// ---------------------------------------------------------------------------

export interface PathAliases {
  paths: Record<string, string | string[]>;
  pkgDir: string;
}

export interface CachedModule {
  c: string;
  exports: Record<string, unknown>;
  _initFn: string | null;
}

export interface CompileOptions {
  optimize?: boolean;
  libraryMode?: boolean;
  modulePrefix?: string;
  noCache?: boolean;
  debugLines?: boolean;
  sourcemap?: boolean;
  strict?: string[] | null;
  defaultNumber?: string;
  importedModules?: Record<string, Record<string, SymbolInfo> | null>;
  sourceToPath?: Record<string, string>;
  depInitFns?: string[];
  _compilingStack?: Set<string>;
  _aliases?: PathAliases | null;
  [key: string]: unknown;
}

export interface CompileResult {
  c: string;
  warnings: unknown[];
  exports: Record<string, unknown>;
  _cacheKey: string | null;
  _initFn: string | null;
  lineMap?: number[][] | null;
  _sourceFiles?: string[];
}

// ---------------------------------------------------------------------------
// Incremental compilation cache
// ---------------------------------------------------------------------------

export function _cacheKey(src: string, modulePrefix: string, depKeys: [string, string][], version: string = COMPILER_VERSION): string {
  const depStr = depKeys.map(([p, k]: [string, string]) => `${p}:${k}`).sort().join('\n');
  return createHash('sha256').update(`${version}\n${src}\n${modulePrefix}\n${depStr}`).digest('hex').slice(0, 24);
}

export function _cacheGet(key: string): CachedModule | null {
  const p = join(CACHE_DIR, key + '.json');
  if (!existsSync(p)) return null;
  try {
    const reviver = (_: string, v: unknown) => v && typeof v === 'object' && '__bigint' in v ? BigInt((v as Record<string, unknown>).__bigint as string) : v;
    return JSON.parse(readFileSync(p, 'utf8'), reviver);
  } catch { return null; }
}

export function _cacheSet(key: string, data: CachedModule): void {
  mkdirSync(CACHE_DIR, { recursive: true });
  const replacer = (_: string, v: unknown) => typeof v === 'bigint' ? { __bigint: v.toString() } : v;
  writeFileSync(join(CACHE_DIR, key + '.json'), JSON.stringify(data, replacer), 'utf8');
}

// ---------------------------------------------------------------------------
// Path resolution
// ---------------------------------------------------------------------------

export function findPackageJson(startDir: string): string | null {
  let dir = startDir;
  while (true) {
    const candidate = join(dir, PACKAGE_FILE);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function loadPathAliases(inputPath: string): PathAliases | null {
  const pkgPath = findPackageJson(dirname(inputPath));
  if (!pkgPath) return null;
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    if (pkg.paths && typeof pkg.paths === 'object') {
      return { paths: pkg.paths, pkgDir: dirname(pkgPath) };
    }
  } catch {}
  return null;
}

export function resolveAlias(source: string, aliases: PathAliases | null): string {
  if (!aliases) return source;
  const { paths, pkgDir } = aliases;
  for (const [pattern, targets] of Object.entries(paths)) {
    const target = Array.isArray(targets) ? targets[0] : targets;
    if (!target) continue;
    if (pattern.endsWith('/*')) {
      const prefix = pattern.slice(0, -2);
      if (source === prefix || source.startsWith(prefix + '/')) {
        const rest = source.slice(prefix.length);
        const resolved = resolve(pkgDir, target.replace(/\/\*$/, '') + rest);
        return resolved;
      }
    } else if (source === pattern) {
      const resolved = resolve(pkgDir, target);
      return resolved;
    }
  }
  return source;
}

export function resolveLocalImport(baseDir: string, source: string): string | null {
  // Exact path first (#306): './a.tsc' must resolve to the file itself, not
  // to a.tsc.tsc / a.tsc/index.tsc; the existsSync guard keeps the candidate
  // free for extension-less sources (TS resolver order: exact, then suffix).
  for (const candidate of [
    resolve(baseDir, source),
    resolve(baseDir, source + '.tsc'),
    resolve(baseDir, source, 'index.tsc'),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function resolvePackageImport(pkgName: string, fromDir: string): string | null {
  let dir = fromDir;
  while (true) {
    const pkgDir = join(dir, PACKAGES_DIR, pkgName);
    if (existsSync(pkgDir)) {
      const manifestPath = join(pkgDir, PACKAGE_FILE);
      if (existsSync(manifestPath)) {
        let manifest: { main?: string } | null = null;
        try {
          manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
        } catch {}
        if (manifest?.main) {
          const mainPath = resolve(pkgDir, manifest.main);
          if (existsSync(mainPath)) return mainPath;
          // #253: 'main' is authoritative (npm model) — a broken entry
          // point is an explicit error, not a silent fallback to the
          // index.tsc candidates below.
          const msg = `cannot resolve import '${pkgName}': 'main' ('${manifest.main}') from its ${PACKAGE_FILE} does not exist (${mainPath})`;
          throw Object.assign(new Error(msg), { isTscErrorBag: true, errors: [
            Object.assign(new Error(msg), { isTscError: true, filename: basename(manifestPath), line: null, col: null, endCol: null, src: null, label: null, spans: [], help: [`fix the 'main' field in ${manifestPath} or restore the file`], notes: [], code: null, kind: 'error' })
          ]});
        }
      }
      // Code first, declarations second: a package shipping both resolves to
      // its implementation; declaration-only packages (ambient types, platform
      // profiles) resolve to index.d.tsc — DeclareFunction/DeclarePlatform
      // nodes compile to no C, the import only binds the types/externs.
      for (const candidate of [join(pkgDir, 'index.tsc'), join(pkgDir, 'index.d.tsc'), join(pkgDir, 'src', 'main.tsc')]) {
        if (existsSync(candidate)) return candidate;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Compile TSC → C string (recursive for local imports)
// ---------------------------------------------------------------------------

export function compileTsc(inputPath: string, opts: CompileOptions = {}): CompileResult {
  const src      = readFileSync(inputPath, 'utf8');
  const filename = basename(inputPath);
  const tokens   = lex(src, filename);
  const { ast: parsedAst, errors: parseErrors } = parse(tokens, filename, src);

  if (parseErrors.length > 0) {
    const bag = parseErrors.map(e => Object.assign(e, { kind: 'error' }));
    throw { isTscErrorBag: true, errors: bag };
  }

  let   ast      = parsedAst;

  if (opts.optimize) ast = optimize(ast);

  // Recursively compile local imports (./… or ../…) depth-first
  const importedModules = { ...(opts.importedModules || {}) };
  const sourceToPath = { ...(opts.sourceToPath || {}) };
  const compilingStack = opts._compilingStack ?? new Set<string>();
  const aliases = opts._aliases ?? loadPathAliases(inputPath);
  const depCParts: string[] = [];
  const depCacheKeys: [string, string][] = [];
  const depInitFns: string[] = [];

  if (compilingStack.has(inputPath)) {
    const cycle = [...compilingStack, inputPath].map(p => basename(p)).join(' → ');
    throw Object.assign(new Error(`Circular import detected: ${cycle}`), { isTscErrorBag: true, errors: [
      Object.assign(new Error(`Circular import detected: ${cycle}`), { isTscError: true, filename, line: null, col: null, endCol: null, src: null, label: null, spans: [], help: ['break the cycle by extracting shared types into a third module'], notes: [], code: null, kind: 'error' })
    ]});
  }
  compilingStack.add(inputPath);

  for (const node of ast.body) {
    if (node.kind !== 'Import' && node.kind !== 'ExportFrom') continue;
    const source = node.source;
    if (!source) continue;

    // Ambient modules (TS `declare module "x"`) declare their own types and
    // externs in this very file — the import binds them, no dep file exists.
    if (ast.body.some((d) => d.kind === 'DeclareModule' && d.moduleName === source)) continue;

    const resolvedSource = resolveAlias(source, aliases);
    const isAbsResolved = resolvedSource !== source && resolve(resolvedSource) === resolvedSource;

    let depPath;
    if (isAbsResolved) {
      for (const candidate of [resolvedSource, resolvedSource + '.tsc', join(resolvedSource, 'index.tsc')]) {
        if (existsSync(candidate)) { depPath = candidate; break; }
      }
    } else {
      if (!source.startsWith('./') && !source.startsWith('../')) {
        depPath = resolvePackageImport(source, dirname(inputPath));
      } else {
        depPath = resolveLocalImport(dirname(inputPath), source);
      }
    }
    if (!depPath) {
      // #306 follow-up: an unresolvable import is an explicit error, not a
      // silent skip that surfaces later as E419 unknown identifier (or worse,
      // as a reference to an undeclared symbol in the emitted C). Any std/*
      // import is registry/builtin territory (STDLIB_MODULES functions, or
      // codegen-global types like Buffer/DataView/Math bound without an
      // import) — none of them has a dep file, by design.
      if (source.startsWith('std/') || STDLIB_MODULES[source]) continue;
      const tried = source.startsWith('./') || source.startsWith('../')
        ? `tried '${source}', '${source}.tsc', '${source}/index.tsc'`
        : isAbsResolved
          ? `tried '${resolvedSource}', '${resolvedSource}.tsc', '${resolvedSource}/index.tsc'`
          : `no package directory found (expected index.tsc, index.d.tsc, src/main.tsc or a ${PACKAGE_FILE} 'main')`;
      const msg = `cannot resolve import '${source}' from ${filename}: ${tried}`;
      throw Object.assign(new Error(msg), { isTscErrorBag: true, errors: [
        Object.assign(new Error(msg), { isTscError: true, filename, line: node.line ?? null, col: node.col ?? null, endCol: node.endCol ?? null, src: null, label: null, spans: [], help: [
          source.startsWith('./') || source.startsWith('../')
            ? 'create the file, or fix the path — the .tsc extension and /index.tsc are appended automatically'
            : 'install the package (tsclang install) or check the name',
        ], notes: [], code: null, kind: 'error' })
      ]});
    }
    sourceToPath[source] = depPath;
    if (importedModules[depPath]) continue;

    const isPackageImport = !source.startsWith('./') && !source.startsWith('../') && !isAbsResolved;
    const depPrefix = isPackageImport
      ? source.replace(/[^a-zA-Z0-9]/g, '_').replace(/^_+/, '') + '_'
      : basename(depPath, extname(depPath)).replace(/[^a-zA-Z0-9]/g, '_') + '_';
    const depResult = compileTsc(depPath, {
      ...opts,
      libraryMode: true,
      modulePrefix: depPrefix,
      // .d.tsc deps are ambient modules: their top-level declares are exports
      declarationModule: depPath.endsWith('.d.tsc'),
      importedModules,
      sourceToPath,
      _compilingStack: compilingStack,
      _aliases: aliases,
    });
    importedModules[depPath] = depResult.exports as Record<string, SymbolInfo>;
    depCParts.push(depResult.c);
    if (depResult._cacheKey) depCacheKeys.push([depPath, depResult._cacheKey]);
    if (depResult._initFn) depInitFns.push(depResult._initFn);
  }
  compilingStack.delete(inputPath);

  // Pre-codegen semantic checks (#208): unknown types, undeclared identifiers,
  // duplicate declarations, literal/annotation mismatches — before codegen and
  // before the cache, so a cached artifact is always semantically valid.
  // Semantic warnings come back on the success path (none currently — W013
  // retired with shared-cell closures, #295 v2c).
  const semWarnings = checkSemantics(ast, filename, src, { strict: opts.strict, defaultNumber: opts.defaultNumber, entryFile: !opts.libraryMode });

  // Unicode identifiers → ASCII-mangled C names. Runs after semantic checks
  // (diagnostics keep source names) and before codegen / the artifact cache.
  renameUnicodeIdents(ast);

  const modulePrefix = opts.modulePrefix ?? '';
  const noCache = opts.noCache || opts.debugLines;
  let cacheKey: string | null = null;
  if (opts.libraryMode && !noCache) {
    cacheKey = _cacheKey(src, modulePrefix, depCacheKeys);
    const cached = _cacheGet(cacheKey);
    if (cached) {
      process.stdout.write('cache-hit-identical\n');
      const cachedC = depCParts.length > 0
        ? (depCParts.join('\n').trimEnd() + '\n\n' + cached.c)
        : cached.c;
      return { c: cachedC, warnings: semWarnings, exports: cached.exports, _cacheKey: cacheKey, _initFn: cached._initFn ?? null };
    }
  }

  const result = codegen(ast, filename, src, { ...opts, importedModules, sourceToPath, depInitFns });

  const lineMap = opts.sourcemap ? _buildLineMap(src, result.c) : null;

  let c = result.c;
  if (depCParts.length > 0) {
    const depBlock = depCParts.join('\n').trimEnd() + '\n';
    if (opts.libraryMode) {
      c = depBlock + '\n' + c;
    } else {
      const sepIdx = c.indexOf('\n\n');
      c = sepIdx >= 0
        ? c.slice(0, sepIdx + 2) + depBlock + '\n' + c.slice(sepIdx + 2)
        : depBlock + '\n' + c;
    }
  }

  if (opts.libraryMode && cacheKey) {
    _cacheSet(cacheKey, { c: result.c, exports: result.exports, _initFn: result._initFn ?? null });
  }

  return { c, warnings: [...semWarnings, ...result.warnings], exports: result.exports, _cacheKey: cacheKey, _initFn: result._initFn ?? null, lineMap, _sourceFiles: [inputPath, ...Object.keys(importedModules)] };
}

// ---------------------------------------------------------------------------
// Source map helper
// ---------------------------------------------------------------------------

export function _buildLineMap(tscSrc: string, cSrc: string): number[][] {
  const tscLines = tscSrc.split('\n');
  const cLines   = cSrc.split('\n');

  const tscStmtLines: number[] = [];
  for (let i = 0; i < tscLines.length; i++) {
    const t = tscLines[i].trim();
    if (t && !t.startsWith('//') && t !== '{' && t !== '}') {
      tscStmtLines.push(i + 1);
    }
  }

  const cStmtLines: number[] = [];
  for (let i = 0; i < cLines.length; i++) {
    const t = cLines[i].trim();
    if (t && !t.startsWith('#') && !t.startsWith('//') && t !== '{' && t !== '}') {
      cStmtLines.push(i + 1);
    }
  }

  const mappings: number[][] = [];
  const len = Math.min(tscStmtLines.length, cStmtLines.length);
  for (let i = 0; i < len; i++) {
    mappings.push([tscStmtLines[i], cStmtLines[i]]);
  }
  return mappings;
}
