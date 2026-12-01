// meta-opts.ts — meta.json (+ tsc.package.json strict) → codegen opts.
// Shared by runner.ts (test execution) and regen.ts (expected.c regeneration),
// so both always resolve options identically.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKAGE_FILE, PROFILES_DIR } from '@tsclang/shared';
import { loadProfile as loadProfileImpl } from '../../../cli/src/cli/profile-loader.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const PROFILES_PATH = join(ROOT, 'packages', 'compiler', PROFILES_DIR);

function loadProfile(name) {
  return loadProfileImpl(name, PROFILES_PATH);
}

// Convert meta.json + flags.txt to codegen opts (bypasses CLI flag parsing)
export function metaToOpts(testDir) {
  const opts = {};
  const metaPath = join(testDir, 'meta.json');
  let meta = {};
  if (existsSync(metaPath)) {
    try { meta = JSON.parse(readFileSync(metaPath, 'utf8')); } catch {}
  }

  // Also read tsc.package.json (some tests specify config here)
  const pkgPath = join(testDir, PACKAGE_FILE);
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      if (pkg.strict && !meta.strict) meta.strict = Array.isArray(pkg.strict) ? pkg.strict : [pkg.strict];
    } catch {}
  }

  // Profile-based capabilities
  if (meta.profile) {
    const prof = loadProfile(meta.profile);
    if (prof) {
      opts.target = prof.target || meta.profile;
      if (prof.allocator) opts.allocator = prof.allocator;
      if (prof.async) opts.scheduler = prof.async;
      if (prof.defaultNumber) opts.defaultNumber = prof.defaultNumber;
      opts.capabilities = prof;
    }
  }

  // Direct meta overrides
  if (meta.target) opts.target = meta.target;
  if (meta.defaultNumber) opts.defaultNumber = meta.defaultNumber;
  if (meta.allocator) opts.allocator = meta.allocator;
  if (meta.scheduler) opts.scheduler = meta.scheduler;
  if (meta.ramSize) opts.ramSize = meta.ramSize;
  if (meta.stackSize) opts.stackSize = meta.stackSize;
  if (meta.optimize) opts.optimize = true;
  if (meta.debug) opts.debugLines = true;
  if (meta.strict) opts.strict = Array.isArray(meta.strict) ? meta.strict : [meta.strict];

  return opts;
}
