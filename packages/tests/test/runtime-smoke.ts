// Runtime smoke: tsc_out_*/tsc_err_* family vs stdio reference — byte-identical.
// PLAN-IO.md phase 1 (issue #324, epic #323).
//
// Compiles three C programs against packages/compiler/src/runtime/runtime.h:
//   ref.c  — printf/fwrite/fputc reference (how console emission works today)
//   fam.c  — the same output produced only via tsc_out_*/tsc_err_*
//   bind.c — tsc_console_bind retarget + NULL reset + out/err independence
// and asserts byte-identical stdout/stderr, exact bind results, exit codes.
//
// On Windows MSYS2 gcc must run inside its bash environment (cc1.exe needs the
// MSYS2 runtime) — same approach as test/runner.ts (shared helpers from
// @tsclang/test-engine). Program output goes to files so shell noise can never
// contaminate the byte comparison.
//
// Compiler: gcc by default; override with TSC_RUNTIME_SMOKE_CC.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bashLoginArgs, msys2Bash, shQuote, toMsysPath } from '@tsclang/test-engine';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const runtimeDir = join(root, 'packages/compiler/src/runtime');
const workDir = join(root, '.tsclang-tmp/runtime-smoke');
const cc = process.env.TSC_RUNTIME_SMOKE_CC ?? 'gcc';
const exeSuffix = process.platform === 'win32' ? '.exe' : '';
const bash = msys2Bash();

rmSync(workDir, { recursive: true, force: true });
mkdirSync(workDir, { recursive: true });

function fail(msg: string, detail?: unknown): void {
  console.error(`❌ ${msg}`);
  if (detail !== undefined) console.error(detail);
  process.exitCode = 1;
}

interface RunResult {
  ok: boolean;
  stage: 'compile' | 'run';
  log: string;
  status: number | null;
  stdout: Buffer;
  stderr: Buffer;
}

const empty = Buffer.alloc(0);

function readOr(p: string): Buffer {
  return existsSync(p) ? readFileSync(p) : empty;
}

function buildAndRun(name: string): RunResult {
  const src = join(workDir, `${name}.c`);
  const exe = join(workDir, name + exeSuffix);
  if (bash) {
    // One bash script: compile, then run with stdout/stderr redirected to files.
    const m = (p: string) => shQuote(toMsysPath(p));
    const script = [
      `${cc} -I ${m(runtimeDir)} -o ${m(exe)} ${m(src)} 2> ${m(join(workDir, `${name}.cc.log`))} || exit 1`,
      `${m(exe)} > ${m(join(workDir, `${name}.out.bin`))} 2> ${m(join(workDir, `${name}.err.bin`))}; echo $? > ${m(join(workDir, `${name}.code`))}`,
    ].join('\n');
    const r = spawnSync(bash, bashLoginArgs(script), { encoding: 'utf8' });
    const ccLog = existsSync(join(workDir, `${name}.cc.log`))
      ? readFileSync(join(workDir, `${name}.cc.log`), 'utf8')
      : (r.stderr || r.stdout || '').trim();
    if (!existsSync(join(workDir, `${name}.code`))) {
      return { ok: false, stage: 'compile', log: ccLog || `bash exited ${r.status}`, status: null, stdout: empty, stderr: empty };
    }
    const code = parseInt(readFileSync(join(workDir, `${name}.code`), 'utf8').trim(), 10);
    return { ok: true, stage: 'run', log: ccLog, status: code, stdout: readOr(join(workDir, `${name}.out.bin`)), stderr: readOr(join(workDir, `${name}.err.bin`)) };
  }
  const c = spawnSync(cc, ['-I', runtimeDir, '-o', exe, src], { encoding: 'utf8' });
  if (c.status !== 0) {
    return { ok: false, stage: 'compile', log: (c.stderr || c.stdout || '').trim(), status: null, stdout: empty, stderr: empty };
  }
  const x = spawnSync(exe, { encoding: 'buffer' });
  if (x.error) return { ok: false, stage: 'run', log: x.error.message, status: null, stdout: empty, stderr: empty };
  return { ok: true, stage: 'run', log: '', status: x.status, stdout: x.stdout ?? empty, stderr: x.stderr ?? empty };
}

function firstDiff(a: Buffer, b: Buffer): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}

function describeDiff(label: string, ref: Buffer, fam: Buffer): string {
  const at = firstDiff(ref, fam);
  return [
    `${label}: ${ref.length} vs ${fam.length} bytes, first diff at ${at}`,
    `  ref: ${ref.subarray(0, 96).toString('hex')}`,
    `  fam: ${fam.subarray(0, 96).toString('hex')}`,
  ].join('\n');
}

// --- ref.c: stdio reference -------------------------------------------------
const refC = `#include "runtime.h"

int main(void) {
    TSC_INIT();
    printf("hello");
    printf("");
    printf("with\\nnewline\\t tab");
    printf("unicode-utf8: \\u043f\\u0440\\u0438\\u0432\\u0435\\u0442");
    printf("|");
    fwrite("mem\\0bytes", 1, 9, stdout);
    { const uint8_t b[4] = { 0x00, 0xFF, 0x01, 0x80 }; fwrite(b, 1, 4, stdout); }
    printf("|");
    fputc('A', stdout); fputc('\\n', stdout); fputc('\\0', stdout); fputc('\\x7F', stdout);
    printf("|");
    printf("true"); printf("false");
    printf("|");
    printf("%d", 0); printf("%d", 42); printf("%d", -42);
    printf("%d", -2147483647 - 1); printf("%d", 2147483647);
    printf("|");
    printf("%u", 0u); printf("%u", 4294967295u);
    printf("|");
    printf("%d", 0); printf("%d", -1); printf("%d", 42); printf("%d", -255);
    printf("%d", 1000); printf("%d", 32767); printf("%d", -32767 - 1);
    printf("|");
    printf("%u", 0u); printf("%u", 1u); printf("%u", 255u); printf("%u", 1000u); printf("%u", 65535u);
    printf("|");
    printf("%lld", 0LL); printf("%lld", -9223372036854775807LL - 1); printf("%lld", 9223372036854775807LL);
    printf("|");
    printf("%llu", 0ULL); printf("%llu", 18446744073709551615ULL);
    printf("|");
    printf("%s", tsc_dtoa(0.0)); printf("%s", tsc_dtoa(-0.0)); printf("%s", tsc_dtoa(1.5));
    printf("%s", tsc_dtoa(-1.5)); printf("%s", tsc_dtoa(3.0)); printf("%s", tsc_dtoa(1e100));
    printf("%s", tsc_dtoa(1e-7)); printf("%s", tsc_dtoa(0.1)); printf("%s", tsc_dtoa(123456789.123));
    printf("%s", tsc_dtoa(NAN)); printf("%s", tsc_dtoa(INFINITY)); printf("%s", tsc_dtoa(-INFINITY));
    printf("|");
    printf("%s", tsc_dec_dtoa(15000, 10000, 4)); printf("%s", tsc_dec_dtoa(-15000, 10000, 4));
    printf("%s", tsc_dec_dtoa(0, 100, 2));
    printf("|");
    { String s = STR_LIT("String-literal"); fwrite(s.data, 1, s.length, stdout); }
    { String s = tsc_f64_to_string(2.5); fwrite(s.data, 1, s.length, stdout); tsc_string_release(s); }
    printf("|");
    fprintf(stderr, "err-str");
    fwrite("err\\0mem", 1, 7, stderr);
    fprintf(stderr, "%d", -2147483647 - 1);
    fprintf(stderr, "%d", -32767 - 1); fprintf(stderr, "%u", 65535u);
    fprintf(stderr, "%s", tsc_dtoa(NAN));
    { String s = STR_LIT("err-string"); fwrite(s.data, 1, s.length, stderr); }
    return 0;
}
`;

// --- fam.c: the family, no printf at all -------------------------------------
const famC = `#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_str("hello");
    tsc_out_str("");
    tsc_out_str("with\\nnewline\\t tab");
    tsc_out_str("unicode-utf8: \\u043f\\u0440\\u0438\\u0432\\u0435\\u0442");
    tsc_out_str("|");
    tsc_out_mem((const uint8_t *)"mem\\0bytes", 9);
    { const uint8_t b[4] = { 0x00, 0xFF, 0x01, 0x80 }; tsc_out_mem(b, 4); }
    tsc_out_str("|");
    tsc_out_ch('A'); tsc_out_ch('\\n'); tsc_out_ch('\\0'); tsc_out_ch('\\x7F');
    tsc_out_str("|");
    tsc_out_bool(true); tsc_out_bool(false);
    tsc_out_str("|");
    tsc_out_i32(0); tsc_out_i32(42); tsc_out_i32(-42);
    tsc_out_i32(-2147483647 - 1); tsc_out_i32(2147483647);
    tsc_out_str("|");
    tsc_out_u32(0u); tsc_out_u32(4294967295u);
    tsc_out_str("|");
    tsc_out_i16(0); tsc_out_i16(-1); tsc_out_i16(42); tsc_out_i16(-255);
    tsc_out_i16(1000); tsc_out_i16(32767); tsc_out_i16(-32767 - 1);
    tsc_out_str("|");
    tsc_out_u16(0); tsc_out_u16(1); tsc_out_u16(255); tsc_out_u16(1000); tsc_out_u16(65535);
    tsc_out_str("|");
    tsc_out_i64(0LL); tsc_out_i64(-9223372036854775807LL - 1); tsc_out_i64(9223372036854775807LL);
    tsc_out_str("|");
    tsc_out_u64(0ULL); tsc_out_u64(18446744073709551615ULL);
    tsc_out_str("|");
    tsc_out_f64(0.0); tsc_out_f64(-0.0); tsc_out_f64(1.5);
    tsc_out_f64(-1.5); tsc_out_f64(3.0); tsc_out_f64(1e100);
    tsc_out_f64(1e-7); tsc_out_f64(0.1); tsc_out_f64(123456789.123);
    tsc_out_f64(NAN); tsc_out_f64(INFINITY); tsc_out_f64(-INFINITY);
    tsc_out_str("|");
    tsc_out_dec(15000, 10000, 4); tsc_out_dec(-15000, 10000, 4);
    tsc_out_dec(0, 100, 2);
    tsc_out_str("|");
    { String s = STR_LIT("String-literal"); tsc_out_string(s); }
    { String s = tsc_f64_to_string(2.5); tsc_out_string(s); tsc_string_release(s); }
    tsc_out_str("|");
    tsc_err_str("err-str");
    tsc_err_mem((const uint8_t *)"err\\0mem", 7);
    tsc_err_i32(-2147483647 - 1);
    tsc_err_i16(-32767 - 1); tsc_err_u16(65535);
    tsc_err_f64(NAN);
    { String s = STR_LIT("err-string"); tsc_err_string(s); }
    return 0;
}
`;

// --- bind.c: retarget, NULL reset, out/err independence ----------------------
const bindC = `#include "runtime.h"
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

static char out_store[128];
static size_t out_stored = 0;
static char err_store[128];
static size_t err_stored = 0;

static size_t capture_out_write(void *self, const uint8_t *buf, size_t len) {
    (void)self;
    if (out_stored + len > sizeof(out_store)) len = sizeof(out_store) - out_stored;
    memcpy(out_store + out_stored, buf, len);
    out_stored += len;
    return len;
}
static size_t capture_err_write(void *self, const uint8_t *buf, size_t len) {
    (void)self;
    if (err_stored + len > sizeof(err_store)) len = sizeof(err_store) - err_stored;
    memcpy(err_store + err_stored, buf, len);
    err_stored += len;
    return len;
}

int main(void) {
    TSC_INIT();
#ifdef _WIN32
    /* byte-exact expectations: no CRLF translation on Windows */
    _setmode(_fileno(stdout), _O_BINARY);
    _setmode(_fileno(stderr), _O_BINARY);
#endif
    Writer_vtable out_vt = { capture_out_write };
    Writer_vtable err_vt = { capture_err_write };
    Writer out_cap = { NULL, &out_vt };
    Writer err_cap = { NULL, &err_vt };

    /* out retargeted to capture; err untouched */
    tsc_console_bind(&out_cap);
    tsc_out_str("CAPTURED:");
    tsc_out_i32(-42);
    tsc_console_bind(NULL); /* NULL restores the default sink */

    tsc_out_str("|out-default|\\n");
    tsc_out_mem((const uint8_t *)out_store, out_stored);

    /* err retargeted separately */
    tsc_console_bind_err(&err_cap);
    tsc_err_str("E");
    tsc_err_ch('!');
    tsc_console_bind_err(NULL);
    tsc_err_mem((const uint8_t *)err_store, err_stored);

    return 0;
}
`;

// --- diag.c: runtime diagnostics go through the bound err Writer -----------
// PLAN-IO.md phase 3 (#326): panic/trace/time formatting must flow through
// tsc_err_* so a bound Writer captures them (byte-identical stderr text, no
// printf anywhere in the runtime's own emission paths).
const diagC = `#include "runtime.h"
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

static char err_store[256];
static size_t err_stored = 0;
static size_t capture_write(void *self, const uint8_t *buf, size_t len) {
    (void)self;
    if (err_stored + len > sizeof(err_store)) len = sizeof(err_store) - err_stored;
    memcpy(err_store + err_stored, buf, len);
    err_stored += len;
    return len;
}
/* tsc_throw/tsc_panic exit(); the atexit hook dumps what they wrote */
static void dump_err_store(void) { fwrite(err_store, 1, err_stored, stdout); }

int main(void) {
    TSC_INIT();
#ifdef _WIN32
    /* byte-exact expectations: no CRLF translation on Windows */
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    atexit(dump_err_store);

    /* _tsc_fmt_ms3: fixed-3 replacement of fprintf "%.3f" (timing values) */
    {
        char b[32];
        struct { double v; const char *want; } cases[] = {
            { 0.0, "0.000" }, { 1.0, "1.000" }, { 12.345, "12.345" },
            { 2.675, "2.675" }, { 0.0005, "0.001" }, { 999999.999, "999999.999" },
            { 1234567.5, "1234567.500" }, { -3.5, "-3.500" },
        };
        for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
            size_t n = _tsc_fmt_ms3(b, cases[i].v);
            if (strcmp(b, cases[i].want) != 0 || n != strlen(cases[i].want)) return 2;
        }
    }

    /* #380: 16-bit formatters must agree with the 32-bit ones over the shared
     * range — bits<32 console routing relies on byte-identical output */
    {
        char b16[8], b32[12];
        static const int32_t iv[] = { 0, 1, -1, 42, -42, 255, -255, 1000, 32767, -32767 - 1 };
        for (size_t i = 0; i < sizeof(iv) / sizeof(iv[0]); i++) {
            size_t n16 = _tsc_fmt_i16(b16, (int16_t)iv[i]);
            size_t n32 = _tsc_fmt_i32(b32, iv[i]);
            if (n16 != n32 || strcmp(b16, b32) != 0) return 3;
        }
        static const uint32_t uv[] = { 0, 1, 42, 255, 1000, 32767, 65535 };
        for (size_t i = 0; i < sizeof(uv) / sizeof(uv[0]); i++) {
            size_t n16 = _tsc_fmt_u16(b16, (uint16_t)uv[i]);
            size_t n32 = _tsc_fmt_u32(b32, uv[i]);
            if (n16 != n32 || strcmp(b16, b32) != 0) return 3;
        }
    }

    Writer_vtable vt = { capture_write };
    Writer cap = { NULL, &vt };
    tsc_console_bind_err(&cap);
    tsc_console_trace(STR_LIT("boot"));
    tsc_throw("E411", STR_LIT("boom"));
    return 0;
}
`;

writeFileSync(join(workDir, 'ref.c'), refC);
writeFileSync(join(workDir, 'fam.c'), famC);
writeFileSync(join(workDir, 'bind.c'), bindC);
writeFileSync(join(workDir, 'diag.c'), diagC);

const results = new Map<string, RunResult>();
for (const name of ['ref', 'fam', 'bind', 'diag']) {
  const r = buildAndRun(name);
  results.set(name, r);
  if (!r.ok) fail(`build ${name} failed at ${r.stage} (${cc})`, r.log);
}
if (process.exitCode) {
  console.error(`\nruntime-smoke: FAIL (${cc})`);
  process.exit(1);
}

const ref = results.get('ref')!;
const fam = results.get('fam')!;
const bind = results.get('bind')!;

if (ref.status !== 0) fail(`ref exited with ${ref.status}`);
if (fam.status !== 0) fail(`fam exited with ${fam.status}`);
if (bind.status !== 0) fail(`bind exited with ${bind.status}`);

if (!ref.stdout.equals(fam.stdout)) fail('stdout mismatch ref vs fam', describeDiff('stdout', ref.stdout, fam.stdout));
if (!ref.stderr.equals(fam.stderr)) fail('stderr mismatch ref vs fam', describeDiff('stderr', ref.stderr, fam.stderr));

if (ref.stdout.length < 64) fail('reference stdout suspiciously small — matrix incomplete');

const bindOut = '|out-default|\nCAPTURED:-42';
if (!bind.stdout.equals(Buffer.from(bindOut, 'utf8'))) {
  fail('bind stdout mismatch', describeDiff('bind stdout', Buffer.from(bindOut, 'utf8'), bind.stdout));
}
if (!bind.stderr.equals(Buffer.from('E!', 'utf8'))) {
  fail('bind stderr mismatch', describeDiff('bind stderr', Buffer.from('E!', 'utf8'), bind.stderr));
}

// diag: ms3 matrix passed (exit 2 otherwise), panic exits 1, and BOTH the
// trace and the panic text land in the bound err Writer byte-identically
const diag = results.get('diag')!;
if (diag.status === 3) fail('diag: _tsc_fmt_i16/u16 vs i32/u32 invariant mismatch');
if (diag.status === 2) fail('diag: _tsc_fmt_ms3 matrix mismatch');
if (diag.status !== 1) fail(`diag: tsc_throw exited with ${diag.status} (expected 1)`);
const diagWant = 'Trace: boot\npanic[E411]: boom\n';
if (!diag.stdout.equals(Buffer.from(diagWant, 'utf8'))) {
  fail('diag: bound-Writer capture mismatch', describeDiff('diag stdout', Buffer.from(diagWant, 'utf8'), diag.stdout));
}
if (diag.stderr.length !== 0) fail('diag: leaked to real stderr', diag.stderr.toString());

if (process.exitCode) {
  console.error(`\nruntime-smoke: FAIL (${cc})`);
  process.exit(1);
} else {
  console.log(`✅ runtime-smoke: tsc_out_*/tsc_err_* byte-identical with stdio (${ref.stdout.length} stdout / ${ref.stderr.length} stderr bytes, bind ok) [${cc}]`);
}
