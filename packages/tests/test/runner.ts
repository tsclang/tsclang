#!/usr/bin/env node
// TSClang test runner
// Supports three input types: .tsc, .json (config), .sh (CLI)
// Three test kinds: [R] run, [F] fragment (C-compare only), [E] compiler error

import { readdir, readFile, mkdir, rm, copyFile } from 'fs/promises';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { spawn, spawnSync } from 'child_process';
import { join, resolve, dirname, basename, extname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath, pathToFileURL } from 'url';
import { compileTsc, renderDiagnostic } from '@tsclang/compiler';
import { PACKAGE_FILE, C_STANDARD_FLAG, GCC_WARN_FLAGS, GCC_LINK_FLAGS, DEFAULT_AVR_MCU, DEFAULT_AVR_FREQ, DEFAULT_CONSOLE_BAUD, TSC_DEFINES, RUNTIME_DIR, PROFILES_DIR, SIZE_OPTIMIZE_FLAG, WIN32_LINK_FLAGS, buildNdkCompileArgs } from '@tsclang/shared';
import { normalizeC, toWslPath, toMsysPath, msys2Bash, bashLoginArgs, androidTargetFlagFor, buildAdbShellArgs, parseAdbRunOut, ndkClangTool, libuvDirsForTriple } from '@tsclang/test-engine';
import { metaToOpts } from './lib/meta-opts.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..', '..', '..');
const DOC_DIR = join(ROOT, 'packages', 'tests', 'test', 'cases');
const TSCLANG_BIN_JS = join(ROOT, 'packages', 'cli', 'dist', 'index.js');
const TSCLANG_BIN_TS = join(ROOT, 'packages', 'cli', 'src', 'index.ts');
const TSCLANG_BIN = existsSync(TSCLANG_BIN_JS) ? TSCLANG_BIN_JS : TSCLANG_BIN_TS;
const USE_TSX = !existsSync(TSCLANG_BIN_JS);
const TSX_LOADER = pathToFileURL(join(ROOT, 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs')).href;
const RUNTIME_INC = join(ROOT, 'packages', 'compiler', RUNTIME_DIR);

// ---------------------------------------------------------------------------
// ANSI helpers
// ---------------------------------------------------------------------------
const tty = process.stdout.isTTY;
const c = (code, s) => tty ? `\x1b[${code}m${s}\x1b[0m` : s;
const green  = s => c('32', s);
const red    = s => c('31', s);
const yellow = s => c('33', s);
const dim    = s => c('2',  s);
const bold   = s => c('1',  s);
const cyan   = s => c('36', s);

// ---------------------------------------------------------------------------
// CLI args
// ---------------------------------------------------------------------------
const args = process.argv.slice(2);
const filterArgs  = args.filter(a => !a.startsWith('--'));
const filterArg   = filterArgs.length > 0 ? filterArgs.join(' ') : null;
const flagVerbose = args.includes('--verbose') || args.includes('-v');
const flagHelp    = args.includes('--help')    || args.includes('-h');
const flagFail    = args.includes('--fail-fast');
const flagNoGcc   = args.includes('--no-gcc');

if (flagHelp) {
  console.log(`Usage: node test/runner.js [filter] [options]

  filter        substring match against test path (e.g. "03-types", "let/bool")
  --verbose     print full diff on failure
  --fail-fast   stop after first failure
  --no-gcc      skip gcc compile/run steps (C-compare only)
  --help        show this message

Examples:
  node test/runner.js 03-types
  node test/runner.js let/bool-false --verbose
  node test/runner.js 13-build --no-gcc
`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Subprocess helper
// ---------------------------------------------------------------------------
// On Windows, MSYS2 gcc requires its own bash environment to work (cc1.exe
// needs the MSYS2 runtime). Detection + path conversion live in the shared
// test-engine module (src/compilers/msys2.ts) — deduplicated here.
const MSYS2_BASH = msys2Bash();

function run(cmd, args, opts = {}, stdinData) {
  return new Promise(resolve => {
    // stdin: 'ignore' by default — a test binary must never inherit the
    // runner's interactive stdin (io cases would hang); with stdinData it
    // becomes a pipe fed from the case's stdin.txt (#327).
    const proc = spawn(cmd, args, {
      ...opts, shell: false,
      stdin: stdinData === undefined ? 'ignore' : 'pipe',
    });
    let stdout = '';
    let stderr = '';
    if (proc.stdin && stdinData !== undefined) {
      proc.stdin.on('error', () => {});
      proc.stdin.end(stdinData);
    }
    proc.stdout?.on('data', d => { stdout += d; });
    proc.stderr?.on('data', d => { stderr += d; });
    proc.on('error', err => resolve({ code: 1, stdout, stderr: err.message }));
    proc.on('close', code => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

function runShell(script, opts = {}, stdinData) {
  // Use MSYS2 bash on Windows so Unix shell scripts work
  const sh     = MSYS2_BASH ?? (process.platform === 'win32' ? 'cmd' : 'sh');
  const shArgs = MSYS2_BASH ? bashLoginArgs(script)
    : process.platform === 'win32' ? ['/c', script]
    : ['-c', script];
  return new Promise(resolve => {
    const proc = spawn(sh, shArgs, {
      ...opts, shell: false,
      stdin: stdinData === undefined ? 'ignore' : 'pipe',
    });
    let stdout = '';
    let stderr = '';
    if (proc.stdin && stdinData !== undefined) {
      proc.stdin.on('error', () => {});
      proc.stdin.end(stdinData);
    }
    proc.stdout?.on('data', d => { stdout += d; });
    proc.stderr?.on('data', d => { stderr += d; });
    proc.on('error', err => resolve({ code: 1, stdout, stderr: err.message }));
    proc.on('close', code => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

function normalizeOut(s) {
  return s.replace(/\r\n/g, '\n').trimEnd();
}

function normalizeAvrOut(s) {
  const lines = s.replace(/\r\n/g, '\n').split('\n');
  const filtered = lines.filter(l => {
    const clean = l.replace(/\x1b\[[0-9;]*m/g, '').trim();
    if (clean.startsWith('Loaded ') || clean.startsWith('Load HEX ') || clean.startsWith('signal caught')) return false;
    return true;
  });
  // simavr renders CR/LF bytes of the UART as literal dots; the console
  // transport sends CRLF (two dots), a raw stream (std/io) sends LF (one).
  // Trailing dots are a display artifact, not program output.
  const uart = filtered.map(l => l.replace(/\x1b\[[0-9;]*m/g, '').replace(/\.+$/, '').trimEnd()).filter(l => l.length > 0);
  return uart.join('\n').trimEnd();
}

// ---------------------------------------------------------------------------
// Test discovery
// ---------------------------------------------------------------------------

// Detect which input file a test dir has
function detectInput(testDir) {
  if (existsSync(join(testDir, 'input.tsc')))  return 'tsc';
  if (existsSync(join(testDir, 'input.json'))) return 'json';
  if (existsSync(join(testDir, 'input.sh')))   return 'sh';
  return null;
}

async function walkDir(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const results = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const full = join(dir, e.name);
    if (detectInput(full)) {
      results.push(full);
    } else {
      results.push(...await walkDir(full));
    }
  }
  return results;
}

// Classify test by input type + present expected files
async function classifyTest(testDir) {
  const inputType = detectInput(testDir);
  if (!inputType) return null;

  const hasC          = existsSync(join(testDir, 'expected.c'));
  const hasOut        = existsSync(join(testDir, 'expected.out'));
  const hasErr        = existsSync(join(testDir, 'expected.error'));
  const hasRuntimeErr = existsSync(join(testDir, 'expected.runtime-error'));
  const hasWarning    = existsSync(join(testDir, 'expected.warning'));
  const hasNoWarning  = existsSync(join(testDir, 'expected.no-warning'));

  if (hasErr) return { kind: 'E', inputType };

  if (inputType === 'tsc') {
    if (hasC && hasOut) return { kind: 'R', inputType, hasWarning, hasNoWarning };
    if (hasC && hasRuntimeErr) return { kind: 'RE', inputType, hasWarning, hasNoWarning };
    if (hasC)           return { kind: 'F', inputType, hasWarning, hasNoWarning };
    return null; // tsc test with no expected files — skip
  }

  // json / sh tests: only need expected.out or expected.error
  if (hasOut) return { kind: 'R', inputType };
  return null;
}

function relPath(p) {
  return p.replace(ROOT + '/', '').replace(ROOT + '\\', '').replace(/\\/g, '/');
}

// ---------------------------------------------------------------------------
// gcc helper
// ---------------------------------------------------------------------------
let gccAvailable = null;
async function checkGcc() {
  if (gccAvailable !== null) return gccAvailable;
  // On Windows with MSYS2 bash: test that gcc can actually compile, not just --version
  if (MSYS2_BASH) {
    const r = await runShell('gcc --version');
    gccAvailable = r.code === 0;
  } else {
    const r = await run('gcc', ['--version']);
    gccAvailable = r.code === 0;
  }
  return gccAvailable;
}

async function gccCompile(cFile, outBin, { compileOnly = false } = {}) {
  const extraLibs = process.platform === 'win32' ? WIN32_LINK_FLAGS.join(' ') : '';
  if (MSYS2_BASH) {
    // On Windows: run gcc via MSYS2 bash so cc1.exe has the correct runtime environment
    const inc  = existsSync(RUNTIME_INC) ? `-I${toMsysPath(RUNTIME_INC)}` : '';
    const src  = toMsysPath(cFile);
    const out  = toMsysPath(outBin);
    // compileOnly: translate to object (-c, no linking) — a [F] fragment has
    // no environment, so extern symbols it calls are not expected to resolve
    const mode = compileOnly ? '-c' : '';
    const libs = compileOnly ? '' : ` ${GCC_LINK_FLAGS.join(' ')} ${extraLibs}`;
    const cmd  = `gcc ${mode} ${src} -o ${out} ${inc} ${GCC_WARN_FLAGS.join(' ')} ${C_STANDARD_FLAG}${libs}`;
    return runShell(cmd);
  }
  const compileArgs = compileOnly ? ['-c'] : [];
  compileArgs.push(cFile, '-o', outBin);
  if (existsSync(RUNTIME_INC)) compileArgs.push(`-I${RUNTIME_INC}`);
  compileArgs.push(...GCC_WARN_FLAGS, C_STANDARD_FLAG);
  if (!compileOnly) compileArgs.push(...GCC_LINK_FLAGS);
  if (!compileOnly && extraLibs) compileArgs.push(extraLibs);
  return run('gcc', compileArgs);
}

// ---------------------------------------------------------------------------
// AVR toolchain helpers (via WSL on Windows)
// ---------------------------------------------------------------------------
const HAS_WSL = process.platform === 'win32'
  ? (() => { try { const r = spawnSync('wsl', ['--list'], { timeout: 5000 }); return r.status === 0; } catch { return false; } })()
  : false;


let avrGccAvailable = null;
async function checkAvrGcc() {
  if (avrGccAvailable !== null) return avrGccAvailable;
  if (HAS_WSL) {
    const r = await runWsl('avr-gcc --version');
    avrGccAvailable = r.code === 0;
  } else {
    const r = await run('avr-gcc', ['--version']);
    avrGccAvailable = r.code === 0;
  }
  return avrGccAvailable;
}

let simavrAvailable = null;
async function checkSimavr() {
  if (simavrAvailable !== null) return simavrAvailable;
  if (HAS_WSL) {
    const r = await runWsl('which simavr 2>/dev/null');
    simavrAvailable = r.code === 0;
  } else {
    const r = await run('simavr', ['--help']);
    simavrAvailable = r.code === 0;
  }
  return simavrAvailable;
}

function runWsl(cmd, opts = {}) {
  return new Promise(resolve => {
    const proc = spawn('wsl', ['bash', '-c', cmd], { ...opts, shell: false });
    let stdout = '';
    let stderr = '';
    proc.stdout?.on('data', d => { stdout += d; });
    proc.stderr?.on('data', d => { stderr += d; });
    proc.on('error', err => resolve({ code: 1, stdout, stderr: err.message }));
    proc.on('close', code => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

async function avrGccCompile(cFile, elfFile, defines = []) {
  const incDir = RUNTIME_INC;
  const args = [
    cFile, '-o', elfFile,
    '-I', incDir,
    `-mmcu=${DEFAULT_AVR_MCU}`, C_STANDARD_FLAG, SIZE_OPTIMIZE_FLAG,
    `-D${TSC_DEFINES.EMBEDDED}`,
    ...defines,
  ];
  if (HAS_WSL) {
    const wSrc = toWslPath(cFile);
    const wOut = toWslPath(elfFile);
    const wInc = toWslPath(incDir);
    const tmpSrc = `/tmp/tsclang_${Date.now()}.c`;
    const tmpOut = `/tmp/tsclang_${Date.now()}.elf`;
    const cpResult = await runWsl(`cp ${wSrc} ${tmpSrc}`);
    if (cpResult.code !== 0) return cpResult;
    const result = await runWsl(`avr-gcc ${tmpSrc} -o ${tmpOut} -I ${wInc} -mmcu=${DEFAULT_AVR_MCU} ${C_STANDARD_FLAG} ${SIZE_OPTIMIZE_FLAG} -D${TSC_DEFINES.EMBEDDED} ${defines.join(' ')}`);
    if (result.code === 0) {
      await runWsl(`cp ${tmpOut} ${wOut}`);
    }
    await runWsl(`rm -f ${tmpSrc} ${tmpOut}`);
    return result;
  }
  return run('avr-gcc', args);
}

async function avrObjcopy(elfFile, hexFile) {
  if (HAS_WSL) {
    const wElf = toWslPath(elfFile);
    const wHex = toWslPath(hexFile);
    const tmpElf = `/tmp/tsclang_${Date.now()}.elf`;
    const tmpHex = `/tmp/tsclang_${Date.now()}.hex`;
    const cpResult = await runWsl(`cp ${wElf} ${tmpElf}`);
    if (cpResult.code !== 0) return cpResult;
    const result = await runWsl(`avr-objcopy -O ihex ${tmpElf} ${tmpHex}`);
    if (result.code === 0) {
      await runWsl(`cp ${tmpHex} ${wHex}`);
    }
    await runWsl(`rm -f ${tmpElf} ${tmpHex}`);
    return result;
  }
  return run('avr-objcopy', ['-O', 'ihex', elfFile, hexFile]);
}

async function runSimavr(hexFile, mcu = DEFAULT_AVR_MCU, freq = DEFAULT_AVR_FREQ, timeoutMs = 5000) {
  if (HAS_WSL) {
    const wHex = toWslPath(hexFile);
    const tmpHex = `/tmp/tsclang_${Date.now()}.hex`;
    const cpResult = await runWsl(`cp ${wHex} ${tmpHex}`);
    if (cpResult.code !== 0) return cpResult;
    const result = await runWsl(`timeout ${Math.ceil(timeoutMs / 1000)} simavr -m ${mcu} -f ${freq} -uart0:stdio ${tmpHex} 2>&1 || true`);
    await runWsl(`rm -f ${tmpHex}`);
    return result;
  }
  return run('simavr', ['-m', mcu, '-f', String(freq), '-uart0:stdio', hexFile]);
}

// ---------------------------------------------------------------------------
// Android NDK helpers (#283 run tier: ndk-clang cross-compile, adb run)
// ---------------------------------------------------------------------------
let ndkClangAvailable = null;
async function checkNdkClang() {
  if (ndkClangAvailable !== null) return ndkClangAvailable;
  const r = await run(ndkClangTool(), ['--version']);
  ndkClangAvailable = r.code === 0;
  return ndkClangAvailable;
}

let adbAbiCache = null;
async function adbDeviceAbi() {
  if (adbAbiCache !== null) return adbAbiCache;
  // adb missing entirely → ENOENT surfaces as code 1 via run()'s error handler
  const r = await run('adb', ['shell', 'getprop', 'ro.product.cpu.abi']);
  adbAbiCache = r.code === 0 ? r.stdout.replace(/\r?\n/g, '').trim() : '';
  return adbAbiCache;
}

async function ndkClangCompile(cFile, outFile, abi, libuv) {
  const args = buildNdkCompileArgs({
    cPath: cFile,
    outPath: outFile,
    runtimeInclude: RUNTIME_INC,
    // Isolated-bundle clang needs --sysroot spelled out after the repack; a
    // PATH-installed NDK driver locates its own — same contract as build.ts
    sysroot: process.env.TSC_NDK_SYSROOT || undefined,
    targetFlag: androidTargetFlagFor(abi),
    // #287: -I/-L/-luv/-ldl when the generated C selects the libuv scheduler
    libuv,
  });
  return run(ndkClangTool(), args);
}

/** Push → chmod → run with the __TSC_EXIT marker → cleanup. adb does not
 *  forward the remote exit code, so parseAdbRunOut recovers it from stdout. */
async function adbRun(binary, timeoutMs = 5000) {
  const remote = `/data/local/tmp/tsc_${process.pid}_${Date.now()}`;
  const push = await run('adb', ['push', binary, remote]);
  if (push.code !== 0) return { code: 1, stdout: '', stderr: `adb push failed: ${push.stderr}` };
  await run('adb', ['shell', `chmod 755 ${remote}`]);
  const shell = await run('adb', buildAdbShellArgs(remote), { timeout: timeoutMs });
  await run('adb', ['shell', `rm -f ${remote}`]);
  const parsed = parseAdbRunOut(shell.stdout);
  if (parsed.exitCode === null) {
    return { code: 1, stdout: parsed.stdout, stderr: shell.stderr || 'no __TSC_EXIT marker in adb output' };
  }
  return { code: parsed.exitCode, stdout: parsed.stdout, stderr: shell.stderr };
}


// ---------------------------------------------------------------------------
// Check tsclang binary exists
// ---------------------------------------------------------------------------
let tsclangAvailable = null;
function checkTsclang() {
  if (tsclangAvailable !== null) return tsclangAvailable;
  tsclangAvailable = existsSync(TSCLANG_BIN);
  return tsclangAvailable;
}

// ---------------------------------------------------------------------------
// Test execution
// ---------------------------------------------------------------------------
async function runTest(testDir) {
  const cls = await classifyTest(testDir);
  if (!cls) return { status: 'skip', testDir, reason: 'no expected files' };

  const tmpBase = join(tmpdir(), `tsclang-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  await mkdir(tmpBase, { recursive: true });

  try {
    return await executeTest(testDir, cls, tmpBase);
  } finally {
    await rm(tmpBase, { recursive: true, force: true }).catch(() => {});
  }
}

async function executeTest(testDir, { kind, inputType, hasWarning, hasNoWarning }, tmpBase) {
  switch (inputType) {
    case 'tsc':  return executeTscTest(testDir, kind, tmpBase, { hasWarning, hasNoWarning });
    case 'json': return executeJsonTest(testDir, kind, tmpBase);
    case 'sh':   return executeShTest(testDir, kind, tmpBase);
    default:     return { status: 'skip', testDir, reason: `unknown input type: ${inputType}` };
  }
}

// ---------------------------------------------------------------------------
// Test metadata (meta.json)
// ---------------------------------------------------------------------------
const PROFILES_PATH = join(ROOT, "packages", "compiler", PROFILES_DIR);

// Deduplicated with the CLI loader (#264): the runner used to carry a stale
// copy that only knew built-ins. Same resolution order — a platform package
// in the project's tsc_packages overrides the built-in of the same name.
import { loadProfile as loadProfileImpl } from "../../cli/src/cli/profile-loader.js";
function loadProfile(name) {
  return loadProfileImpl(name, PROFILES_PATH);
}

function readMeta(testDir) {
  const p = join(testDir, 'meta.json');
  if (!existsSync(p)) return { flags: [], profile: null };
  try {
    const meta = JSON.parse(readFileSync(p, 'utf8'));
    const flags = [];

    // Profile-based: pass --platform to CLI for capability resolution
    if (meta.profile) {
      flags.push('--platform', meta.profile);
      const prof = loadProfile(meta.profile);
      const profTarget = prof?.target || null;
      if (prof) {
        const targetName = prof.target || meta.profile;
        flags.push('--target', targetName);
        if (prof.allocator)     flags.push('--allocator', prof.allocator);
        if (prof.async === 'libuv')       flags.push('--async', 'libuv');
        else if (prof.async === 'state_machine') flags.push('--async', 'state_machine');
        else if (prof.async === 'none')   flags.push('--async', 'none');
        if (prof.defaultNumber) flags.push('--default-number', prof.defaultNumber);
      }
      // Meta overrides on top of profile
      if (meta.defaultNumber)  flags.push('--default-number', meta.defaultNumber);
      if (meta.ramSize)        flags.push('--ram-size', String(meta.ramSize));
      if (meta.stackSize)      flags.push('--stack-size', String(meta.stackSize));
      if (meta.optimize)       flags.push('--optimize', 'O2');
      if (meta.debug)          flags.push('--debug');
      if (meta.strict) {
        if (Array.isArray(meta.strict)) flags.push('--strict', meta.strict.join(','));
        else flags.push('--strict', String(meta.strict));
      }
      return { flags, profile: meta.profile, profTarget };
    }

    // Legacy: direct flags (backward compat)
    if (meta.target)         flags.push('--target', meta.target);
    if (meta.defaultNumber)  flags.push('--default-number', meta.defaultNumber);
    if (meta.allocator)      flags.push('--allocator', meta.allocator);
    if (meta.scheduler)      flags.push('--async', meta.scheduler);
    if (meta.ramSize)        flags.push('--ram-size', String(meta.ramSize));
    if (meta.stackSize)      flags.push('--stack-size', String(meta.stackSize));
    if (meta.optimize)       flags.push('--optimize', 'O2');
    if (meta.debug)          flags.push('--debug');
    if (meta.strict) {
      if (Array.isArray(meta.strict)) flags.push('--strict', meta.strict.join(','));
      else flags.push('--strict', String(meta.strict));
    }
    return { flags, profile: null };
  } catch { return { flags: [], profile: null }; }
}

// meta.json → codegen opts lives in lib/meta-opts.ts (shared with regen.ts)

// ---------------------------------------------------------------------------
// .tsc tests — full compiler pipeline
// ---------------------------------------------------------------------------
async function executeTscTest(testDir, kind, tmpBase, { hasWarning, hasNoWarning } = {}) {
  const inputSrc = join(testDir, 'input.tsc');
  const opts = metaToOpts(testDir);
  const profTarget = opts.target || null;

  // Step 1: Compile directly (no subprocess)
  let result, stderr = '';
  try {
    result = compileTsc(inputSrc, opts);
  } catch (e) {
    if (e?.isTscErrorBag) {
      stderr = e.errors.map(err => renderDiagnostic(err, { contextLines: 1 })).join('\n');
      stderr += '\naborting due to ' + e.errors.length + ' error' + (e.errors.length > 1 ? 's' : '') + '\n';
    } else {
      stderr = e?.message || String(e);
    }
    if (kind === 'E') {
      return checkErrorOutput(testDir, stderr);
    }
    return fail(testDir, 'tsclang', `Compiler error: ${stderr}`, stderr);
  }

  if (kind === 'E') {
    return fail(testDir, 'compiler-exit', 'Expected compiler error but compilation succeeded', '');
  }

  // Write C output
  const stem = basename(inputSrc, extname(inputSrc));
  const generatedC = join(tmpBase, stem + '.c');
  writeFileSync(generatedC, result.c);

  const cCompareResult = await compareCOutput(testDir, generatedC);
  if (cCompareResult) return cCompareResult;

  // Warning verification (for tests with expected.warning)
  if (hasWarning) {
    const warningText = (result.warnings || []).map(w => renderDiagnostic(w, { contextLines: 1 })).join('\n');
    const warningResult = await checkErrorOutput(testDir, warningText, 'expected.warning');
    if (warningResult.status !== 'pass') return warningResult;
  }

  // No-warning verification (for tests with expected.no-warning)
  if (hasNoWarning) {
    const wCount = (result.warnings || []).length;
    if (wCount > 0) {
      const wText = (result.warnings || []).map(w => renderDiagnostic(w, { contextLines: 1 })).join('\n');
      return fail(testDir, 'no-warning', `expected 0 warnings but got ${wCount}`, wText);
    }
  }

  if (kind === 'F' || flagNoGcc) {
    if (flagNoGcc) return pass(testDir);
    // [F]: verify C compiles (skip if external libs required)
    const cSrc = await readFile(generatedC, 'utf8');
    if (cSrc.includes(`#define ${TSC_DEFINES.SCHEDULER_LIBUV}`)) return pass(testDir);
    if (!await checkGcc()) return { status: 'skip', testDir, reason: 'gcc not found' };
    // [F] checks the C compiles; a fragment has no link environment, so
    // extern symbols it references (FFI declare) need not resolve
    const gccCheck = await gccCompile(generatedC, join(tmpBase, 'frag_bin'), { compileOnly: true });
    if (gccCheck.code !== 0) return fail(testDir, 'gcc', 'C does not compile', gccCheck.stderr);
    return pass(testDir);
  }

  // Step 3+4: Compile and run [R]
  if (profTarget === 'avr') {
    if (!await checkAvrGcc()) return { status: 'skip', testDir, reason: 'avr-gcc not found (install avr-libc)' };
    const elfFile = join(tmpBase, 'test_avr.elf');
    const hexFile = join(tmpBase, 'test_avr.hex');
    const flagsFromFile = existsSync(join(testDir, 'flags.txt'))
      ? (readFileSync(join(testDir, 'flags.txt'), 'utf8').trim().split(/\s+/).filter(Boolean))
      : [];
    const dFlags = flagsFromFile.filter((f: string) => f.startsWith('-D'));
    const defines = dFlags.length > 0 ? dFlags : [`-D${TSC_DEFINES.NO_POSIX}`, `-D${TSC_DEFINES.NO_STRTOLL}`, `-D${TSC_DEFINES.CONSOLE_UART}`, `-D${TSC_DEFINES.CONSOLE_BAUD}=${DEFAULT_CONSOLE_BAUD}`];
    const avrResult = await avrGccCompile(generatedC, elfFile, defines);
    if (avrResult.code !== 0) return fail(testDir, 'avr-gcc', 'C does not compile with avr-gcc', avrResult.stderr);
    const objcopyResult = await avrObjcopy(elfFile, hexFile);
    if (objcopyResult.code !== 0) return fail(testDir, 'avr-objcopy', 'objcopy failed', objcopyResult.stderr);
    if (!await checkSimavr()) return { status: 'skip', testDir, reason: 'simavr not found' };
    const simResult = await runSimavr(hexFile);
    if (simResult.code !== 0 && !simResult.stdout) return fail(testDir, 'simavr', `simavr exited ${simResult.code}`, simResult.stderr);
    const expectedOut = await readFile(join(testDir, 'expected.out'), 'utf8');
    const actual   = normalizeAvrOut(simResult.stdout);
    const expected = normalizeOut(expectedOut);
    if (actual !== expected) {
      return fail(testDir, 'run', 'stdout mismatch (AVR/simavr)', diffSummary(expected, actual));
    }
    return pass(testDir);
  }

  // Android run tier (#283): compile with ndk-clang always (compile-check is
  // valuable without a device), run over adb only when one answers — the
  // nightly emulator job exercises the full path
  if (profTarget === 'android') {
    if (!await checkNdkClang()) return { status: 'skip', testDir, reason: 'ndk-clang not found (set TSC_NDK_CLANG to the @tsclang/android bundle clang or put ndk-clang on PATH)' };
    const abi = await adbDeviceAbi();
    // #287: the android profile capability is libuv, so the runner passes
    // --async libuv — every android case then links the bundled libuv. Skip
    // (not fail) when the bundle root is absent: the nightly job provides it
    let libuv;
    if (result.c.includes(`#define ${TSC_DEFINES.SCHEDULER_LIBUV}`)) {
      libuv = libuvDirsForTriple(androidTargetFlagFor(abi).slice('--target='.length));
      if (!libuv) {
        return { status: 'skip', testDir, reason: 'libuv bundle not found (set TSC_LIBUV to a root with include/ + lib/<triple>/libuv.a)' };
      }
    }
    const androidBin = join(tmpBase, 'test_android');
    const ndkResult = await ndkClangCompile(generatedC, androidBin, abi, libuv);
    if (ndkResult.code !== 0) return fail(testDir, 'ndk-clang', 'C does not compile with ndk-clang', ndkResult.stderr);
    if (!abi) return { status: 'skip', testDir, reason: 'no adb device connected (android run tier needs a device/emulator)' };
    const adbResult = await adbRun(androidBin);
    if (adbResult.code !== 0 && !adbResult.stdout) return fail(testDir, 'adb', `adb run exited ${adbResult.code}`, adbResult.stderr);
    const expectedOut = await readFile(join(testDir, 'expected.out'), 'utf8');
    const actual   = normalizeOut(adbResult.stdout);
    const expected = normalizeOut(expectedOut);
    if (actual !== expected) {
      return fail(testDir, 'run', 'stdout mismatch (android/adb)', diffSummary(expected, actual));
    }
    return pass(testDir);
  }

  if (!await checkGcc()) return { status: 'skip', testDir, reason: 'gcc not found' };
  const binary = join(tmpBase, 'test_bin');
  const gccResult = await gccCompile(generatedC, binary);
  if (gccResult.code !== 0) return fail(testDir, 'gcc', 'C does not compile', gccResult.stderr);

  if (kind === 'RE') return runAndCheckRuntimeError(testDir, binary);

  return runAndCompare(testDir, binary, []);
}

// ---------------------------------------------------------------------------
// .json tests — config validation
// ---------------------------------------------------------------------------
async function executeJsonTest(testDir, kind) {
  if (!checkTsclang()) {
    return { status: 'skip', testDir, reason: 'tsclang not built (src/index.ts missing)' };
  }

  const inputJson = join(testDir, 'input.json');

  const tscArgs = USE_TSX
    ? ['--import', TSX_LOADER, TSCLANG_BIN, 'validate-config', inputJson]
    : [TSCLANG_BIN, 'validate-config', inputJson];

  const tscResult = await run(
    process.execPath,
    tscArgs,
  );

  if (kind === 'E') {
    if (tscResult.code === 0) {
      return fail(testDir, 'config-exit', 'Expected config error but exited 0', tscResult.stdout);
    }
    return checkErrorOutput(testDir, tscResult.stderr + tscResult.stdout);
  }

  if (tscResult.code !== 0) {
    return fail(testDir, 'config-validate', `validate-config exited ${tscResult.code}`, tscResult.stderr);
  }

  const expectedOut = await readFile(join(testDir, 'expected.out'), 'utf8');
  const actual = normalizeOut(tscResult.stdout);
  const expected = normalizeOut(expectedOut);
  if (actual !== expected) {
    return fail(testDir, 'output', 'stdout mismatch', diffSummary(expected, actual));
  }
  return pass(testDir);
}

// ---------------------------------------------------------------------------
// .sh tests — CLI commands
// ---------------------------------------------------------------------------
async function executeShTest(testDir, kind, tmpBase) {
  if (!checkTsclang()) {
    return { status: 'skip', testDir, reason: 'tsclang not built (src/index.ts missing)' };
  }

  const script = await readFile(join(testDir, 'input.sh'), 'utf8');

  // Copy fixture files (non-special) from test dir to tmpBase.
  // `needs-unix` marks scripts that must run in a real unix environment (e.g. a
  // mock toolchain made of shell shims): on win32 a native spawn executes only
  // .exe, so such a case is re-executed inside WSL instead of MSYS bash.
  // `needs-tools` gates a case on REAL toolchains being present (avr-gcc,
  // emcc, …): the file lists the required commands; the runner probes them
  // and skips the case when any is missing (the corpus skip policy).
  const specialFiles = new Set(['input.sh', 'input.json', 'input.tsc', 'expected.out', 'expected.error', 'expected.c', 'needs-unix', 'needs-tools']);
  const testFiles = await readdir(testDir);
  const needsUnix = testFiles.includes('needs-unix');
  for (const f of testFiles) {
    if (!specialFiles.has(f)) {
      await copyFile(join(testDir, f), join(tmpBase, f));
    }
  }

  if (testFiles.includes('needs-tools')) {
    const reqTools = (await readFile(join(testDir, 'needs-tools'), 'utf8')).trim().split(/\s+/).filter(Boolean);
    // `env:NAME` tokens gate on a non-empty environment variable (e.g. the
    // libuv bundle root TSC_LIBUV) instead of a command — same skip policy
    const probeCmd = reqTools.map(t => t.startsWith('env:')
      ? `[ -n "\${${t.slice(4)}}" ]`
      : `command -v ${t} >/dev/null`).join(' && ');
    const probe = await runShell(probeCmd);
    if (probe.code !== 0) {
      return { status: 'skip', testDir, reason: `needs-tools: lacks [${reqTools.join(', ')}]` };
    }
  }

  // Substitute TSCLANG_BIN in the script so `tsclang` calls work.
  // Use the full node executable path (MSYS2-compatible) so bash can find it.
  const env = { ...process.env };
  if (USE_TSX) env.NODE_OPTIONS = `--import ${TSX_LOADER}`;

  let result;
  if (needsUnix && process.platform === 'win32') {
    // The marker file lists unix commands the script relies on (one line,
    // space-separated). On win32 a needs-unix script runs INSIDE WSL: its mock
    // toolchain (shell shims) must resolve in the CLI's own spawns, which needs
    // a unix runtime end to end — a native win32 spawn executes only .exe.
    // Dist only: the tsx loader path is a win32 file URL, unusable from WSL node.
    if (USE_TSX) {
      return { status: 'skip', testDir, reason: 'needs-unix requires the built CLI (pnpm build)' };
    }
    const reqTools = (await readFile(join(testDir, 'needs-unix'), 'utf8')).trim().split(/\s+/).filter(Boolean);
    const probeCmd = reqTools.map(t => `command -v ${t} >/dev/null`).join(' && ');
    const probe = await runWsl(probeCmd);
    if (probe.code !== 0) {
      return { status: 'skip', testDir, reason: `needs-unix: WSL lacks [${reqTools.join(', ')}]` };
    }
    // wsl.exe passes `wsl bash -c <text>` through an extra shell expansion in
    // the relay: `$PWD`, `$(...)` etc. in the script text are substituted in the
    // RELAY's context (cwd of the node process) before bash parses the residue,
    // silently breaking `PATH="$PWD/..."`. Base64 contains nothing expandable,
    // so the script reaches bash byte-identical.
    const inner = `cd '${toWslPath(tmpBase)}' && ${script.replace(/(?<!@)\btsclang\b/g, `node '${toWslPath(TSCLANG_BIN)}'`)}`;
    const b64 = Buffer.from(inner, 'utf8').toString('base64');
    result = await runWsl(`echo '${b64}' | base64 -d | bash`);
  } else {
    if (needsUnix) {
      // native unix: same probe, executed directly
      const reqTools = (await readFile(join(testDir, 'needs-unix'), 'utf8')).trim().split(/\s+/).filter(Boolean);
      const probeCmd = reqTools.map(t => `command -v ${t} >/dev/null`).join(' && ');
      const probe = await runShell(probeCmd);
      if (probe.code !== 0) {
        return { status: 'skip', testDir, reason: `needs-unix: lacks [${reqTools.join(', ')}]` };
      }
    }
    const nodeExec = MSYS2_BASH ? `"${toMsysPath(process.execPath)}"` : 'node';
    const tscBin   = MSYS2_BASH ? toMsysPath(TSCLANG_BIN) : TSCLANG_BIN;
    const tsclangCmd = USE_TSX
      ? `${nodeExec} --import ${TSX_LOADER} ${JSON.stringify(tscBin)}`
      : `${nodeExec} ${JSON.stringify(tscBin)}`;
    // (?<!@) keeps scoped package names intact: `@tsclang/hello` is an
    // argument, not the command word — substituting it would corrupt the
    // install target (see corpus 13-build/platform/install-build-cycle).
    const patchedScript = script
      .replace(/(?<!@)\bnode\b/g, nodeExec)
      .replace(/(?<!@)\btsclang\b/g, tsclangCmd);

    const finalScript = MSYS2_BASH
      ? `cd "${toMsysPath(tmpBase)}" && ${patchedScript}`
      : patchedScript;

    result = await runShell(finalScript, { cwd: tmpBase, env });
  }

  if (kind === 'E') {
    if (result.code === 0) {
      return fail(testDir, 'sh-exit', 'Expected failure but shell exited 0', result.stdout);
    }
    return checkErrorOutput(testDir, result.stderr + result.stdout);
  }

  if (result.code !== 0) {
    return fail(testDir, 'sh-run', `shell exited ${result.code}`, result.stderr || result.stdout);
  }

  const expectedOut = await readFile(join(testDir, 'expected.out'), 'utf8');
  const actual = normalizeOut(result.stdout);
  const expected = normalizeOut(expectedOut);
  if (actual !== expected) {
    return fail(testDir, 'output', 'stdout mismatch', diffSummary(expected, actual));
  }
  return pass(testDir);
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------
async function checkErrorOutput(testDir, combined, errFile = 'expected.error') {
  const expected = await readFile(join(testDir, errFile), 'utf8');
  const expectedLines = expected.split('\n').map(l => l.trim()).filter(Boolean);
  const missing = expectedLines.filter(line => !combined.includes(line));
  if (missing.length > 0) {
    return fail(
      testDir,
      'error-check',
      `Missing in output:\n${missing.map(l => '  ' + l).join('\n')}`,
      `actual output:\n${combined.slice(0, 500)}`
    );
  }
  return pass(testDir);
}

async function compareCOutput(testDir, generatedCPath) {
  const [actualRaw, expectedRaw] = await Promise.all([
    readFile(generatedCPath, 'utf8'),
    readFile(join(testDir, 'expected.c'), 'utf8'),
  ]);
  const actual   = normalizeC(actualRaw);
  const expected = normalizeC(expectedRaw);
  if (actual !== expected) {
    return fail(testDir, 'c-compare', 'C output mismatch', diffSummary(expected, actual));
  }
  return null; // no error
}

async function runAndCompare(testDir, binary, runArgs) {
  // stdin.txt in the case dir feeds the binary's stdin (io cases, #327);
  // without it stdin is /dev/null (EOF) — never the runner's terminal.
  const stdinPath = join(testDir, 'stdin.txt');
  const stdinData = existsSync(stdinPath) ? await readFile(stdinPath, 'utf8') : undefined;
  const runResult = MSYS2_BASH
    ? await runShell(`"${toMsysPath(binary)}"`, {}, stdinData)
    : await run(binary, runArgs, {}, stdinData);
  const expectedOut = await readFile(join(testDir, 'expected.out'), 'utf8');
  const actual   = normalizeOut(runResult.stdout);
  const expected = normalizeOut(expectedOut);
  if (actual !== expected) {
    return fail(testDir, 'run', 'stdout mismatch', diffSummary(expected, actual));
  }
  return pass(testDir);
}

async function runAndCheckRuntimeError(testDir, binary) {
  const runResult = MSYS2_BASH
    ? await runShell(`"${toMsysPath(binary)}"`)
    : await run(binary, []);
  if (runResult.code === 0) {
    return fail(testDir, 'runtime-error', 'Expected non-zero exit code but exited 0', runResult.stdout || runResult.stderr);
  }
  return checkErrorOutput(testDir, runResult.stderr + runResult.stdout, 'expected.runtime-error');
}

function pass(testDir) {
  return { status: 'pass', testDir };
}

function fail(testDir, step, message, detail = '') {
  return { status: 'fail', testDir, step, message, detail };
}

// ---------------------------------------------------------------------------
// Minimal diff: show first 8 differing lines
// ---------------------------------------------------------------------------
function diffSummary(expected, actual) {
  const expLines = expected.split('\n');
  const actLines = actual.split('\n');
  const maxLen = Math.max(expLines.length, actLines.length);
  const diffs = [];
  for (let i = 0; i < maxLen && diffs.length < 24; i++) {
    const e = expLines[i] ?? '<missing>';
    const a = actLines[i] ?? '<missing>';
    if (e !== a) {
      diffs.push(`  line ${i + 1}:`);
      diffs.push(`    ${red('-')} ${e}`);
      diffs.push(`    ${green('+')} ${a}`);
    }
  }
  if (diffs.length === 0 && expected !== actual) {
    diffs.push('  (trailing whitespace or line-ending difference)');
  }
  const extra = maxLen > 8 ? `  ${dim('... and more')}` : '';
  return diffs.join('\n') + (extra ? '\n' + extra : '');
}

// ---------------------------------------------------------------------------
// Result printer
// ---------------------------------------------------------------------------
function printResult(r) {
  const label = relPath(r.testDir).padEnd(62);
  if (r.status === 'pass') {
    console.log(`  ${green('✓')} ${dim(label)}`);
  } else if (r.status === 'fail') {
    console.log(`  ${red('✗')} ${label} ${dim('[' + r.step + ']')}`);
    if (flagVerbose && r.detail) {
      const indented = r.detail.split('\n').map(l => '    ' + l).join('\n');
      console.log(indented);
    }
  } else {
    console.log(`  ${yellow('-')} ${dim(label + ' (skip: ' + r.reason + ')')}`);
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  console.log(bold('TSClang Test Runner'));
  console.log(dim(`doc:      ${DOC_DIR}`));
  console.log(dim(`tsclang:  ${checkTsclang() ? green('found') : yellow('not built')}` + (checkTsclang() && !USE_TSX ? dim(' (compiled)') : '')));
  console.log(dim(`gcc:      ${await checkGcc() ? green('found') : yellow('not found')}`));
  console.log(dim(`avr-gcc:  ${await checkAvrGcc() ? green('found') : yellow('not found')}`));
  console.log(dim(`simavr:   ${await checkSimavr() ? green('found') : yellow('not found')}`));
  if (flagNoGcc) console.log(dim('mode:     ' + yellow('--no-gcc (skip compile/run)')));
  console.log('');

  let testDirs = await walkDir(DOC_DIR);
  testDirs.sort();

  if (filterArgs.length > 0) {
    const needles = filterArgs.map(f => f.toLowerCase());
    testDirs = testDirs.filter(d => {
      const norm = d.toLowerCase().replace(/\\/g, '/');
      return needles.some(n => norm.includes(n));
    });
    if (testDirs.length === 0) {
      console.log(yellow(`No tests match filter: "${filterArgs.join(', ')}"`));
      process.exit(0);
    }
    const label = filterArgs.length === 1 ? `"${filterArgs[0]}"` : `[${filterArgs.join(', ')}]`;
    console.log(dim(`Filter: ${label} → ${testDirs.length} test(s)\n`));
  } else {
    console.log(dim(`Found ${testDirs.length} test(s)\n`));
  }

  // Group by phase for display
  let lastPhase = '';

  const results = [];
  const CONCURRENCY = 8;

  for (let i = 0; i < testDirs.length; i += CONCURRENCY) {
    const batch = testDirs.slice(i, i + CONCURRENCY);
    const batchResults = await Promise.all(batch.map(runTest));

    for (const r of batchResults) {
      // Phase header
      const phase = relPath(r.testDir).split('/')[0];
      if (phase !== lastPhase) {
        console.log(cyan(`\n  ${phase}`));
        lastPhase = phase;
      }
      printResult(r);
      results.push(r);

      if (flagFail && r.status === 'fail') {
        console.log(red('\n  Stopped (--fail-fast)\n'));
        printSummary(results);
        process.exit(1);
      }
    }
  }

  console.log('');
  printSummary(results);

  const failed = results.filter(r => r.status === 'fail');
  if (failed.length > 0) {
    console.log('');
    console.log(bold('Failures:'));
    for (const r of failed) {
      console.log(`\n  ${red('✗')} ${relPath(r.testDir)}`);
      console.log(`    ${dim('step:')} ${r.step}`);
      const msgLines = r.message.split('\n').map((l, i) => i === 0 ? '    ' + l : '      ' + l);
      console.log(msgLines.join('\n'));
      if (r.detail) {
        const indented = r.detail.split('\n').map(l => '    ' + l).join('\n');
        console.log(indented);
      }
    }
  }

  process.exit(failed.length > 0 ? 1 : 0);
}

function printSummary(results) {
  const passed  = results.filter(r => r.status === 'pass').length;
  const failed  = results.filter(r => r.status === 'fail').length;
  const skipped = results.filter(r => r.status === 'skip').length;

  console.log(bold('Results:'));
  if (passed)  console.log(`  ${green(`✓ ${passed} passed`)}`);
  if (failed)  console.log(`  ${red(`✗ ${failed} failed`)}`);
  if (skipped) console.log(`  ${yellow(`- ${skipped} skipped`)}`);
}

main().catch(err => {
  console.error(red('Runner error: ' + err.message));
  if (flagVerbose) console.error(err.stack);
  process.exit(2);
});
