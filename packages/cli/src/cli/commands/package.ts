import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, rmSync } from 'fs';
import { join, resolve } from 'path';
import { MOCK_REGISTRY, readLock, writeLock, readManifest, resolveRange, manifestAddDependency, manifestRemoveDependency, extractTspkg } from '@tsclang/pm';
import type { LockPackage, LockFile } from '@tsclang/pm';
import { PACKAGE_FILE, PACKAGES_DIR } from '@tsclang/shared';
import { getPositional } from '../args.js';

export function runSearchCommand(args: string[]): void {
  const query = args[1] ?? '';
  const matches = Object.entries(MOCK_REGISTRY).filter(([name]) =>
    !query || name.includes(query)
  );
  if (matches.length === 0) {
    process.stdout.write(`No packages found matching "${query}"\n`);
  } else {
    process.stdout.write(`Found ${matches.length} package${matches.length > 1 ? 's' : ''}${query ? ` matching "${query}"` : ''}:\n`);
    for (const [name, entry] of matches) {
      const latest = (entry.versions ?? []).slice(-1)[0] ?? '?';
      process.stdout.write(`  ${name}@${latest} — ${entry.description ?? ''}\n`);
    }
  }
  process.exit(0);
}

export function runPublishCommand(): void {
  const pkgPath = join(process.cwd(), PACKAGE_FILE);
  if (!existsSync(pkgPath)) {
    process.stderr.write('tsclang publish: tsc.package.json not found\n');
    process.exit(1);
  }
  let pkg: { name?: string; version?: string };
  try { pkg = JSON.parse(readFileSync(pkgPath, 'utf8')); } catch (e) {
    process.stderr.write(`tsclang publish: invalid tsc.package.json: ${(e as Error).message}\n`);
    process.exit(1);
  }
  const { name, version } = pkg;
  if (!name || !version) {
    process.stderr.write('tsclang publish: tsc.package.json must have "name" and "version"\n');
    process.exit(1);
  }

  const files: Record<string, string> = {};
  const collectFiles = (dir: string, base = ''): void => {
    for (const entry of readdirSync(dir)) {
      if (entry === PACKAGES_DIR || entry.startsWith('.')) continue;
      const full = join(dir, entry);
      const rel  = base ? `${base}/${entry}` : entry;
      if (statSync(full).isDirectory()) {
        collectFiles(full, rel);
      // Platform packages carry C headers + toolchain files alongside sources:
      // .tsc (incl. .d.tsc declarations), .h, .cmake (toolchain.cmake).
      } else if (entry.endsWith('.tsc') || entry.endsWith('.h') || entry.endsWith('.cmake') || entry === PACKAGE_FILE) {
        files[rel] = readFileSync(full, 'utf8');
      }
    }
  };
  collectFiles(process.cwd());

  const archive = JSON.stringify({ name, version, files }, null, 2);
  // Scoped names carry '/', which is not a valid filename — materialize with
  // a dash (npm does the same for tarballs): @tsclang/probe → @tsclang-probe-1.0.0.tspkg
  const outFile = join(process.cwd(), `${name.replace('/', '-')}-${version}.tspkg`);
  writeFileSync(outFile, archive, 'utf8');
  const n = Object.keys(files).length;
  process.stdout.write(`Published ${name}@${version} (${n} file${n !== 1 ? 's' : ''})\n`);
  process.exit(0);
}

// #417: only registry-managed entries may be re-resolved by update/sync.
// Platform installs pin version + archive sha256 + ownership snapshots from
// the platform catalog (their manifest spec is not a registry range — and
// their lock source is 'registry', ownership is the marker); git+/local
// sources have no registry versions at all. resolveRange's unknown-package
// fallback would silently mangle such entries, so they are left untouched.
function isRegistryManaged(name: string, entry: LockPackage | undefined): boolean {
  if (entry?.platform !== undefined) return false;
  if (entry?.source !== undefined && entry.source !== 'registry') return false;
  return MOCK_REGISTRY[name] !== undefined;
}

// #419: one lock-sync core shared by bare `install` and bare `update`. The
// lock always mirrors the FULL manifest — dependencies + devDependencies —
// npm style: package-lock records the entire tree (dev entries included),
// --production/--omit affect what gets installed, never lock contents, and
// npm update is all-or-nothing over the same tree. Two diverging copies of
// this loop were exactly how `install --production` pruned dev entries and
// `update` silently re-added them (the prod flip-flop).
function syncLockWithManifest(cmd: 'install' | 'update'): { installed: number; updated: number; removed: number } {
  const manifest = readManifest();
  if (!manifest) {
    process.stderr.write(`tsclang ${cmd}: no tsc.package.json found in current directory\n`);
    process.exit(1);
  }
  const deps: Record<string, string> = {
    ...(manifest.dependencies || {}),
    ...(manifest.devDependencies || {}),
  };
  const lock = readLock();
  let installed = 0, updated = 0;
  for (const [name, range] of Object.entries(deps)) {
    if (!isRegistryManaged(name, lock.packages[name])) {
      // #417: platform/git/local entries keep their pinned version; their
      // own commands (platform update, install) are the way to change them.
      // #426: a fresh dependency unknown to the registry is a loud error —
      // the manifest asks for it, a silent drop with exit 0 is the same
      // class the named install/update branches already reject.
      if (!lock.packages[name]) {
        process.stderr.write(`tsclang ${cmd}: package '${name}' not found in the registry\n`);
        process.exit(1);
      }
      process.stderr.write(`tsclang ${cmd}: '${name}' ${cmd === 'install' ? 'skipped' : 'left as-is'} — not managed by the registry\n`);
      continue;
    }
    const resolved = resolveRange(name, range) ?? range;
    const prev = lock.packages[name]?.version;
    if (!prev) {
      lock.packages[name] = { version: resolved };
      installed++;
    } else if (prev !== resolved) {
      lock.packages[name] = { ...(lock.packages[name] || {}), version: resolved };
      updated++;
    }
  }
  // Prune is manifest-driven over the same full map: only entries removed
  // from the manifest disappear — devDependencies are never pruned by a flag.
  let removed = 0;
  for (const name of Object.keys(lock.packages)) {
    if (!deps[name]) { delete lock.packages[name]; removed++; }
  }
  writeLock(lock);
  return { installed, updated, removed };
}

export function runInstallCommand(args: string[]): void {
  // #419: --production stays an accepted flag (validated by checkUnknownFlags
  // against COMMAND_FLAGS, spec-documented) but affects installation only,
  // never the lock — registry materialization is not implemented yet, so
  // today it changes nothing observable.
  const pkgArg = getPositional(args, 'install');

  if (!pkgArg) {
    const { installed, updated, removed } = syncLockWithManifest('install');
    const parts: string[] = [];
    if (installed) parts.push(`${installed} installed`);
    if (updated) parts.push(`${updated} updated`);
    if (removed) parts.push(`${removed} removed`);
    process.stdout.write((parts.length ? parts.join(', ') : 'Already up to date') + '\n');
    process.exit(0);
  }

  if (pkgArg.endsWith('.tspkg')) {
    const archivePath = resolve(pkgArg);
    if (!existsSync(archivePath)) {
      process.stderr.write(`tsclang install: file not found: ${pkgArg}\n`);
      process.exit(1);
    }
    let archive: { name?: string; version?: string; files?: Record<string, string> };
    try { archive = JSON.parse(readFileSync(archivePath, 'utf8')); } catch (e) {
      process.stderr.write(`tsclang install: invalid .tspkg file: ${(e as Error).message}\n`);
      process.exit(1);
    }
    const { name: pkgName, version: pkgVersion, files } = archive;
    if (!pkgName || !pkgVersion || !files) {
      process.stderr.write('tsclang install: malformed .tspkg (missing name/version/files)\n');
      process.exit(1);
    }
    // Shared zip-slip-safe extraction (platform install uses it for network
    // archives — the same guard belongs on local installs).
    try {
      extractTspkg(files, PACKAGES_DIR, pkgName);
    } catch (e) {
      process.stderr.write(`tsclang install: ${(e as Error).message}\n`);
      process.exit(1);
    }
    manifestAddDependency(pkgName, pkgVersion);
    const lock = readLock();
    lock.packages[pkgName] = { version: pkgVersion, source: 'local' };
    writeLock(lock);
    process.stdout.write(`Installed ${pkgName}@${pkgVersion}\n`);
    process.exit(0);
  }

  // npm semantics: the package is recorded in dependencies of the manifest
  // (creating one when absent) and pinned to an exact version in the lock.
  let pkgName: string, constraint: string, lockVersion: string, pkgSource: string;
  if (pkgArg.startsWith('git+')) {
    pkgName = pkgArg.split('/').pop()!.replace(/\.git$/, '');
    constraint = pkgArg;
    lockVersion = 'git';
    pkgSource = pkgArg;
  } else {
    const atIdx = pkgArg.lastIndexOf('@');
    if (atIdx > 0) {
      pkgName = pkgArg.slice(0, atIdx);
      constraint = pkgArg.slice(atIdx + 1);
      lockVersion = resolveRange(pkgName, constraint) ?? constraint;
    } else {
      pkgName = pkgArg;
      lockVersion = resolveRange(pkgName, 'latest') ?? 'latest';
      constraint = /^\d/.test(lockVersion) ? `^${lockVersion}` : lockVersion;
    }
    pkgSource = 'registry';
  }

  // Honest not-found: an unregistered name must fail loudly instead of
  // creating an empty package dir and a lock entry pinning 'latest'.
  if (pkgSource === 'registry' && !MOCK_REGISTRY[pkgName]) {
    process.stderr.write(`tsclang install: package '${pkgName}' not found in the registry\n`);
    process.exit(1);
  }

  mkdirSync(join(PACKAGES_DIR, pkgName), { recursive: true });
  manifestAddDependency(pkgName, constraint);

  const lock = readLock();
  lock.packages[pkgName] = { version: lockVersion, source: pkgSource };
  writeLock(lock);

  process.stdout.write(`Installed ${pkgName}@${lockVersion}\n`);
  process.exit(0);
}

export function runUpdateCommand(args: string[]): void {
  const pkgArg = getPositional(args, 'update');
  const manifest = readManifest();
  if (!manifest) {
    process.stderr.write('tsclang update: no tsc.package.json found in current directory\n');
    process.exit(1);
  }
  const deps: Record<string, string> = {
    ...(manifest.dependencies || {}),
    ...(manifest.devDependencies || {}),
  };

  if (pkgArg) {
    const lock: LockFile = readLock();
    const range = deps[pkgArg];
    if (range === undefined) {
      process.stderr.write(`tsclang update: package '${pkgArg}' is not in tsc.package.json\n`);
      process.exit(1);
    }
    // #417: refuse to touch entries update cannot honestly re-resolve.
    if (!isRegistryManaged(pkgArg, lock.packages[pkgArg])) {
      const entry = lock.packages[pkgArg];
      const why = entry?.platform !== undefined
        ? `is platform-managed — use 'tsclang platform update'`
        : entry?.source !== undefined
          ? `is installed from ${entry.source === 'local' ? 'a local .tspkg' : entry.source} — reinstall it to change`
          : `is not found in the registry`;
      process.stderr.write(`tsclang update: '${pkgArg}' ${why}\n`);
      process.exit(1);
    }
    const resolved = resolveRange(pkgArg, range) ?? range;
    const prev = lock.packages[pkgArg]?.version;
    const entry: LockPackage = { ...(lock.packages[pkgArg] || {}), version: resolved };
    lock.packages[pkgArg] = entry;
    writeLock(lock);
    process.stdout.write(prev && prev !== resolved
      ? `Updated ${pkgArg} ${prev} -> ${resolved}\n`
      : `Updated ${pkgArg} -> ${resolved}\n`);
    process.exit(0);
  }

  // Bare update: re-resolve every dependency, then sync the lock with the
  // manifest (the auto-install the spec promises) — never wipe the lock.
  // #419: same core as bare install — one full-tree invariant, no per-command
  // dep sets (that divergence was the prod flip-flop).
  const { installed, updated } = syncLockWithManifest('update');
  const changed = installed + updated;
  process.stdout.write(changed
    ? `Updated ${changed} package${changed > 1 ? 's' : ''}\n`
    : 'Already up to date\n');
  process.exit(0);
}

export function runRemoveCommand(args: string[]): void {
  const pkgArg = getPositional(args, 'remove');
  if (!pkgArg) {
    process.stderr.write('tsclang remove: missing package name\n');
    process.exit(1);
  }

  const lock = readLock();
  const inLock = lock.packages[pkgArg] !== undefined;
  const inManifest = manifestRemoveDependency(pkgArg);
  const pkgDir = join(PACKAGES_DIR, pkgArg);
  const onDisk = existsSync(pkgDir);

  if (!inLock && !inManifest && !onDisk) {
    process.stderr.write(`tsclang remove: package '${pkgArg}' is not installed\n`);
    process.exit(1);
  }

  if (inLock) {
    delete lock.packages[pkgArg];
    writeLock(lock);
  }
  if (onDisk) rmSync(pkgDir, { recursive: true, force: true });

  process.stdout.write(`Removed ${pkgArg}\n`);
  process.exit(0);
}
