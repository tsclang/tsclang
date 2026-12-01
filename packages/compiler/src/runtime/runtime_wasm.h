// TSClang WebAssembly runtime
// Target: TSC_WASM (Emscripten / clang wasm32-unknown-unknown)
// No libuv; console.log → imported JS function; tsc_throw → wasm trap.

#pragma once
#ifndef TSCLANG_RUNTIME_WASM_H
#define TSCLANG_RUNTIME_WASM_H

#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include <stdlib.h>
#include <stdio.h>
#include <math.h>

// No libuv (no POSIX event loop on WASM)
#define TSC_NO_LIBUV 1

// JS import: wasm_log(ptr, len) — implemented in JS glue
__attribute__((import_module("env"), import_name("log")))
void _wasm_log(const char *ptr, int32_t len);

static inline void tsc_wasm_puts(const char *s) {
    _wasm_log(s, (int32_t)strlen(s));
}
#define tsc_log(s)  tsc_wasm_puts(s)

// String type: heap-backed (wasm linear memory has malloc)
typedef struct { char *ptr; int32_t len; int32_t cap; } String;

static inline String tsc_str_from(const char *lit) {
    int32_t n = (int32_t)strlen(lit);
    char *p = (char *)malloc((size_t)(n + 1));
    if (!p) { tsc_log("panic[E403]: out of memory"); __builtin_trap(); }
    memcpy(p, lit, (size_t)(n + 1));
    return (String){ .ptr = p, .len = n, .cap = n };
}
static inline void tsc_str_free(String *s) { free(s->ptr); s->ptr = 0; s->len = s->cap = 0; }

// Panic/throw → wasm trap (unreachable instruction)
__attribute__((noreturn)) static inline void tsc_throw(const char *code, const char *msg) { tsc_log(code); tsc_log(msg); __builtin_trap(); }
__attribute__((noreturn)) static inline void tsc_panic(const char *code, const char *msg) { tsc_log(code); tsc_log(msg); __builtin_trap(); }

// TSC_INIT: nothing required for bare wasm32; Emscripten handles its own init
#define TSC_INIT()  do {} while(0)

// WASM exports: functions to be exported to JavaScript
#define WASM_EXPORT  __attribute__((visibility("default")))

// -------------------------------------------------------------------------
// TscRandom — xorshift64 PRNG (same algorithm as runtime.h)
// -------------------------------------------------------------------------
typedef struct { uint64_t state; } TscRandom;
static inline TscRandom tsc_random_seed(uint64_t seed) {
    if (seed == 0) seed = 1;
    return (TscRandom){ seed };
}
static inline uint64_t _tsc_xorshift64(uint64_t *s) {
    uint64_t x = *s;
    x ^= x << 13; x ^= x >> 7; x ^= x << 17;
    return *s = x;
}
static inline int32_t tsc_random_next_i32(TscRandom *r) {
    return (int32_t)(_tsc_xorshift64(&r->state) >> 32);
}
static inline int64_t tsc_random_next_i64(TscRandom *r) {
    return (int64_t)_tsc_xorshift64(&r->state);
}
static inline double tsc_random_next_f64(TscRandom *r) {
    return (double)(_tsc_xorshift64(&r->state) >> 11) / (double)(UINT64_C(1) << 53);
}
static inline int32_t tsc_random_range_i32(TscRandom *r, int32_t lo, int32_t hi) {
    if (hi <= lo) return lo;
    return lo + (int32_t)(_tsc_xorshift64(&r->state) % (uint32_t)(hi - lo));
}

// JS import: random_seed() — returns uint64_t seed from Math.random()
__attribute__((import_module("env"), import_name("random_seed")))
uint64_t _wasm_random_seed(void);
static inline TscRandom tsc_random_default(void) {
    uint64_t seed = _wasm_random_seed();
    if (seed == 0) seed = 1;
    return (TscRandom){ seed };
}

// -------------------------------------------------------------------------
// console.time / console.timeEnd via JS performance.now()
// -------------------------------------------------------------------------
__attribute__((import_module("env"), import_name("time_now")))
double _wasm_time_now(void);

#define TSC_MAX_TIMERS 8
static struct { const char *label; double start; } _tsc_timers[TSC_MAX_TIMERS];
static int _tsc_timer_count = 0;

static inline void tsc_console_time(const char *label) {
    if (_tsc_timer_count < TSC_MAX_TIMERS) {
        _tsc_timers[_tsc_timer_count].label = label;
        _tsc_timers[_tsc_timer_count].start = _wasm_time_now();
        _tsc_timer_count++;
    }
}
static inline void tsc_console_time_end(const char *label) {
    double end = _wasm_time_now();
    for (int i = _tsc_timer_count - 1; i >= 0; i--) {
        if (strcmp(_tsc_timers[i].label, label) == 0) {
            char buf[128];
            snprintf(buf, sizeof(buf), "%s: %.3fms", label, end - _tsc_timers[i].start);
            tsc_wasm_puts(buf);
            for (int j = i; j < _tsc_timer_count - 1; j++) _tsc_timers[j] = _tsc_timers[j + 1];
            _tsc_timer_count--;
            return;
        }
    }
}

// printf → _wasm_log via snprintf buffer
#define printf(...) do { char _tsc_buf[512]; snprintf(_tsc_buf, sizeof(_tsc_buf), __VA_ARGS__); tsc_wasm_puts(_tsc_buf); } while(0)
#define fprintf(stream, ...) do { char _tsc_buf[512]; snprintf(_tsc_buf, sizeof(_tsc_buf), __VA_ARGS__); tsc_wasm_puts(_tsc_buf); } while(0)

// -------------------------------------------------------------------------
// Console streams: tsc_out / tsc_err family + global Writer sinks
// (PLAN-IO.md L2, phase 1; issue #324, epic #323)
// wasm has a single output channel (env.log): out and err share it.
// -------------------------------------------------------------------------
#ifndef TSC_WRITER_DEFINED
#define TSC_WRITER_DEFINED
typedef struct {
    size_t (*write)(void *self, const uint8_t *buf, size_t len);
} Writer_vtable;
typedef struct { void *self; const Writer_vtable *vtable; } Writer;
#endif

// Sinks are pointers; NULL means the env.log default (single wasm channel).
// Kept as plain pointers + inline dispatch (no static Writer objects): unused
// static data would still be emitted and drag the _wasm_log import into
// linkers that never call console output.
static const Writer *tsc_console_out = NULL;
static const Writer *tsc_console_err = NULL;

// JS-compatible double formatting (same algorithm as runtime.h)
static inline int tsc_format_double(char *buf, size_t sz, double v) {
    if (isnan(v)) { size_t n = 3; if (sz <= n) n = sz - 1; memcpy(buf, "NaN", n); buf[n] = '\0'; return (int)n; }
    if (isinf(v)) {
        if (v < 0) { size_t n = 9; if (sz <= n) n = sz - 1; memcpy(buf, "-Infinity", n); buf[n] = '\0'; return (int)n; }
        else       { size_t n = 8; if (sz <= n) n = sz - 1; memcpy(buf, "Infinity", n); buf[n] = '\0'; return (int)n; }
    }
    if (v == 0) { buf[0] = '0'; buf[1] = '\0'; return 1; }
    if (v == (double)(long long)v && fabs(v) < 1e15)
        return snprintf(buf, sz, "%lld", (long long)v);
    int n = snprintf(buf, sz, "%.17g", v);
    for (int prec = 1; prec < 17; prec++) {
        n = snprintf(buf, sz, "%.*g", prec, v);
        if (strtod(buf, NULL) == v) break;
    }
    char *e = strchr(buf, 'e');
    if (!e) e = strchr(buf, 'E');
    if (e) {
        char *sign_ptr = (e[1] == '+' || e[1] == '-') ? &e[1] : NULL;
        char *digits = sign_ptr ? sign_ptr + 1 : e + 1;
        char *first_nonzero = digits;
        while (*first_nonzero == '0' && *(first_nonzero + 1) != '\0') first_nonzero++;
        if (first_nonzero != digits) {
            if (sign_ptr) memmove(sign_ptr + 1, first_nonzero, strlen(first_nonzero) + 1);
            else          memmove(e + 1, first_nonzero, strlen(first_nonzero) + 1);
            n = (int)strlen(buf);
        }
    }
    return n;
}

// Single rotating buffer is enough: every tsc_out_f64 call writes before returning
static inline const char *tsc_dtoa(double v) {
    static char buf[32];
    tsc_format_double(buf, 32, v);
    return buf;
}
static inline const char *tsc_dec_dtoa(int64_t v, int32_t scale, int32_t decimals) {
    static char buf[32];
    int neg = v < 0;
    uint64_t av = neg ? (uint64_t)(-(v + 1)) + 1 : (uint64_t)v;
    uint64_t ipart = av / (uint64_t)scale;
    uint64_t fpart = av % (uint64_t)scale;
    snprintf(buf, 32, "%s%llu.%0*llu", neg ? "-" : "",
             (unsigned long long)ipart, decimals, (unsigned long long)fpart);
    return buf;
}

static inline void _tsc_wout(const void *buf, size_t len) {
    if (tsc_console_out) tsc_console_out->vtable->write(tsc_console_out->self, (const uint8_t *)buf, len);
    else _wasm_log((const char *)buf, (int32_t)len);
}
static inline void _tsc_werr(const void *buf, size_t len) {
    if (tsc_console_err) tsc_console_err->vtable->write(tsc_console_err->self, (const uint8_t *)buf, len);
    else _wasm_log((const char *)buf, (int32_t)len);
}

static inline void tsc_out_str(const char *s) { _tsc_wout(s, strlen(s)); }
static inline void tsc_out_mem(const uint8_t *buf, size_t len) { _tsc_wout(buf, len); }
static inline void tsc_out_string(String s) { _tsc_wout(s.ptr, (size_t)s.len); }
static inline void tsc_out_ch(char c) { _tsc_wout(&c, 1); }
static inline void tsc_out_bool(bool b) { _tsc_wout(b ? "true" : "false", (size_t)(b ? 4 : 5)); }
static inline void tsc_out_i32(int32_t v) { char b[12]; snprintf(b, sizeof(b), "%d", v); _tsc_wout(b, strlen(b)); }
static inline void tsc_out_u32(uint32_t v) { char b[11]; snprintf(b, sizeof(b), "%u", v); _tsc_wout(b, strlen(b)); }
static inline void tsc_out_i64(int64_t v) { char b[22]; snprintf(b, sizeof(b), "%lld", (long long)v); _tsc_wout(b, strlen(b)); }
static inline void tsc_out_u64(uint64_t v) { char b[21]; snprintf(b, sizeof(b), "%llu", (unsigned long long)v); _tsc_wout(b, strlen(b)); }
static inline void tsc_out_f64(double v) { const char *s = tsc_dtoa(v); _tsc_wout(s, strlen(s)); }
static inline void tsc_out_dec(int64_t raw, int32_t scale, int32_t decimals) {
    const char *s = tsc_dec_dtoa(raw, scale, decimals);
    _tsc_wout(s, strlen(s));
}
static inline void tsc_err_str(const char *s) { _tsc_werr(s, strlen(s)); }
static inline void tsc_err_mem(const uint8_t *buf, size_t len) { _tsc_werr(buf, len); }
static inline void tsc_err_string(String s) { _tsc_werr(s.ptr, (size_t)s.len); }
static inline void tsc_err_ch(char c) { _tsc_werr(&c, 1); }
static inline void tsc_err_bool(bool b) { _tsc_werr(b ? "true" : "false", (size_t)(b ? 4 : 5)); }
static inline void tsc_err_i32(int32_t v) { char b[12]; snprintf(b, sizeof(b), "%d", v); _tsc_werr(b, strlen(b)); }
static inline void tsc_err_u32(uint32_t v) { char b[11]; snprintf(b, sizeof(b), "%u", v); _tsc_werr(b, strlen(b)); }
static inline void tsc_err_i64(int64_t v) { char b[22]; snprintf(b, sizeof(b), "%lld", (long long)v); _tsc_werr(b, strlen(b)); }
static inline void tsc_err_u64(uint64_t v) { char b[21]; snprintf(b, sizeof(b), "%llu", (unsigned long long)v); _tsc_werr(b, strlen(b)); }
static inline void tsc_err_f64(double v) { const char *s = tsc_dtoa(v); _tsc_werr(s, strlen(s)); }
static inline void tsc_err_dec(int64_t raw, int32_t scale, int32_t decimals) {
    const char *s = tsc_dec_dtoa(raw, scale, decimals);
    _tsc_werr(s, strlen(s));
}

// Retarget console sinks; NULL restores the env.log default
static inline void tsc_console_bind(const Writer *w) { tsc_console_out = w; }
static inline void tsc_console_bind_err(const Writer *w) { tsc_console_err = w; }

#endif /* TSCLANG_RUNTIME_WASM_H */
