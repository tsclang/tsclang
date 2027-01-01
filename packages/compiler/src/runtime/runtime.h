#pragma once

// POSIX.1-2008 base: clock_gettime/CLOCK_MONOTONIC (1993+), getaddrinfo and
// struct addrinfo for std/net + std/ws (200112+). glibc hides those under
// strict -std=c11 unless the level is stated; mingw declares them anyway.
#ifndef _WIN32
#ifndef __AVR__
#define _POSIX_C_SOURCE 200809L
#endif
#endif


/*

 * TSClang runtime — header-only
 * Included by all generated C files: gcc -I src/runtime
 *
 * Type mapping (TSClang → C):
 *   i8→int8_t   i16→int16_t   i32→int32_t   i64→int64_t
 *   u8→uint8_t  u16→uint16_t  u32→uint32_t  u64→uint64_t
 *   f32→float   f64→double    bool→bool      usize→size_t
 *   string→String
 *
 * console.log(x) rules (see codegen/calls/console.js):
 *   string literal  → printf("...\n")
 *   i32             → printf("%d\n", v)
 *   i16/i8          → printf("%d\n", (int)v)
 *   u32             → printf("%u\n", v)
 *   u16/u8          → printf("%u\n", (unsigned)v)
 *   i64             → printf("%lld\n", (long long)v)
 *   u64             → printf("%llu\n", (unsigned long long)v)
 *   f64             → tsc_dtoa(v) → printf("%s\n", ...)
 *   f32             → tsc_dtoa((double)v) → printf("%s\n", ...)
 *   bool            → printf("%s\n", v ? "true" : "false")
 *   char            → printf("%c\n", v)
 *   size_t          → printf("%u\n", (unsigned)v)
 *   String          → printf("%s\n", v.data)  (%.*s for string refs)
 *   String* (deref) → printf("%s\n", v->data)
 *   multi-arg       → single printf with merged format string
 * console.error/warn/debug → fprintf(stderr, ...)
 */

#pragma once

// POSIX.1-2008 base: clock_gettime/CLOCK_MONOTONIC (1993+), getaddrinfo and
// struct addrinfo for std/net + std/ws (200112+). glibc hides those under
// strict -std=c11 unless the level is stated; mingw declares them anyway.
#ifndef _WIN32
#ifndef __AVR__
#define _POSIX_C_SOURCE 200809L
#endif
#endif


#ifdef _MSC_VER
#define _CRT_SECURE_NO_WARNINGS
#endif

#include <stdio.h>
#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>
#include <string.h>
#include <math.h>
#include <float.h>
#include <time.h>
#include <stdlib.h>
#include <stdarg.h>
#include <ctype.h>
#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#endif
#ifdef __AVR__
/* io.h declares the UART registers used by _tsc_console_init (TSC_CONSOLE_UART);
 * pgmspace.h alone does not pull it in */
#include <avr/io.h>
#include <avr/pgmspace.h>
#endif
#if !defined(TSC_EMBEDDED) && !defined(__STDC_NO_ATOMICS__)
#include <stdatomic.h>
#define TSC_HAS_C11_ATOMICS 1
#else
#define TSC_HAS_C11_ATOMICS 0
#endif

/* ISR fallback for non-AVR targets (avr-libc defines the real one) */
#ifndef __AVR_ARCH__
#ifndef ISR
#define ISR(vector) void vector##_handler(void)
#endif
#endif

/* Math constants — POSIX extensions, not guaranteed by C99 */
#ifndef M_E
#define M_E        2.718281828459045235360
#endif
#ifndef M_LOG2E
#define M_LOG2E    1.442695040888963407360
#endif
#ifndef M_LOG10E
#define M_LOG10E   0.434294481903251827651
#endif
#ifndef M_LN2
#define M_LN2      0.693147180559945309417
#endif
#ifndef M_LN10
#define M_LN10     2.302585092994045684018
#endif
#ifndef M_PI
#define M_PI       3.141592653589793238463
#endif
#ifndef M_SQRT2
#define M_SQRT2    1.414213562373095048802
#endif
#ifndef M_SQRT1_2
#define M_SQRT1_2  0.707106781186547524401
#endif

/* -------------------------------------------------------------------------
 * Decimal fixed-point types: d8_t, d16_t, d32_t, d64_t
 * Storage is signed integer, value = raw / scale.
 * d8/d16: scale=100 (2 decimals), d32: scale=10000 (4 decimals), d64: scale=100000000 (8 decimals)
 * ------------------------------------------------------------------------- */
typedef int8_t  d8_t;
typedef int16_t d16_t;
typedef int32_t d32_t;
typedef int64_t d64_t;

/* __int128 availability: define TSC_FORCE_NO_INT128 to test the portable fallback */
#if defined(__SIZEOF_INT128__) && !defined(TSC_FORCE_NO_INT128)
#  define TSC_HAS_INT128 1
#else
#  define TSC_HAS_INT128 0
#endif

/* Portable 128-bit helpers for platforms without __int128 (MSVC, 32-bit) */
#if !TSC_HAS_INT128
/* Unsigned 64x64 -> 128-bit multiply */
static inline void tsc_mulu128(uint64_t a, uint64_t b, uint64_t *hi, uint64_t *lo) {
    uint64_t aH = a >> 32, aL = a & 0xFFFFFFFFu;
    uint64_t bH = b >> 32, bL = b & 0xFFFFFFFFu;
    uint64_t p0 = aL * bL;
    uint64_t p1 = aL * bH;
    uint64_t p2 = aH * bL;
    uint64_t p3 = aH * bH;
    uint64_t mid = (p0 >> 32) + (p1 & 0xFFFFFFFFu) + (p2 & 0xFFFFFFFFu);
    *lo = (p0 & 0xFFFFFFFFu) | (mid << 32);
    *hi = p3 + (p1 >> 32) + (p2 >> 32) + (mid >> 32);
}
/* Unsigned 128/64 -> 64-bit division. Requires nhi < d (quotient fits in 64 bits). */
static inline uint64_t tsc_divu128by64(uint64_t nhi, uint64_t nlo, uint64_t d) {
    uint64_t q = 0;
    uint64_t r = nhi;
    for (int i = 63; i >= 0; i--) {
        uint64_t shifted = (r << 1) | ((nlo >> i) & 1u);
        if ((r >> 63) || shifted >= d) { r = shifted - d; q |= (1ULL << i); }
        else r = shifted;
    }
    return q;
}
#endif

/* Decimal multiply: result = round_half_away_from_zero(a * b / scale) */
static inline d8_t tsc_mul_d8(d8_t a, d8_t b) {
    int16_t prod = (int16_t)a * (int16_t)b;
    if (prod >= 0) prod += 50; else prod -= 50;
    return (d8_t)(prod / 100);
}
static inline d16_t tsc_mul_d16(d16_t a, d16_t b) {
    int32_t prod = (int32_t)a * (int32_t)b;
    if (prod >= 0) prod += 50; else prod -= 50;
    return (d16_t)(prod / 100);
}
static inline d32_t tsc_mul_d32(d32_t a, d32_t b) {
    int64_t prod = (int64_t)a * (int64_t)b;
    if (prod >= 0) prod += 5000; else prod -= 5000;
    return (d32_t)(prod / 10000);
}
static inline d64_t tsc_mul_d64(d64_t a, d64_t b) {
#if TSC_HAS_INT128
    __int128 prod = (__int128)a * (__int128)b;
    if (prod >= 0) prod += 50000000; else prod -= 50000000;
    return (d64_t)(prod / 100000000);
#else
    /* Portable fallback: 128-bit multiply via tsc_mulu128, then divide by S=1e8 */
    int neg = (a < 0) ^ (b < 0);
    uint64_t ua = a < 0 ? 0 - (uint64_t)a : (uint64_t)a;
    uint64_t ub = b < 0 ? 0 - (uint64_t)b : (uint64_t)b;
    uint64_t phi, plo;
    tsc_mulu128(ua, ub, &phi, &plo);
    /* Round half away from zero: add S/2 = 50000000 */
    plo += 50000000ULL;
    if (plo < 50000000ULL) phi++;
    /* Divide 128-bit by S=1e8 (fits in 32 bits, so nhi < S is guaranteed) */
    uint64_t result = tsc_divu128by64(phi, plo, 100000000ULL);
    return neg ? -(d64_t)result : (d64_t)result;
#endif
}

/* Decimal divide: result = round_half_away_from_zero(a * scale / b) */
static inline d8_t tsc_div_d8(d8_t a, d8_t b) {
    int16_t num = (int16_t)a * 100;
    int16_t half = b < 0 ? (int16_t)(-(int16_t)b / 2) : (int16_t)(b / 2);
    if (num >= 0) num += half; else num -= half;
    return (d8_t)(num / b);
}
static inline d16_t tsc_div_d16(d16_t a, d16_t b) {
    int32_t num = (int32_t)a * 100;
    int32_t half = b < 0 ? -(b / 2) : b / 2;
    if (num >= 0) num += half; else num -= half;
    return (d16_t)(num / b);
}
static inline d32_t tsc_div_d32(d32_t a, d32_t b) {
    int64_t num = (int64_t)a * 10000;
    int64_t half = b < 0 ? -(b / 2) : b / 2;
    if (num >= 0) num += half; else num -= half;
    return (d32_t)(num / b);
}
static inline d64_t tsc_div_d64(d64_t a, d64_t b) {
#if TSC_HAS_INT128
    __int128 num = (__int128)a * 100000000;
    __int128 half = b < 0 ? -((__int128)b / 2) : (__int128)b / 2;
    if (num >= 0) num += half; else num -= half;
    return (d64_t)(num / b);
#else
    /* Portable fallback: compute |a|*S as 128-bit, divide by |b| with rounding */
    int neg = (a < 0) ^ (b < 0);
    uint64_t ua = a < 0 ? 0 - (uint64_t)a : (uint64_t)a;
    uint64_t ub = b < 0 ? 0 - (uint64_t)b : (uint64_t)b;
    uint64_t nhi, nlo;
    tsc_mulu128(ua, 100000000ULL, &nhi, &nlo);
    /* Round half away from zero: add |b|/2 */
    uint64_t half = ub / 2;
    nlo += half;
    if (nlo < half) nhi++;
    uint64_t result = tsc_divu128by64(nhi, nlo, ub);
    return neg ? -(d64_t)result : (d64_t)result;
#endif
}

/* -------------------------------------------------------------------------
 * Allocation helpers — fail-fast on OOM
 * All heap allocations in the runtime go through these wrappers.
 * If malloc/realloc returns NULL, a panic is emitted instead of a segfault.
 * ------------------------------------------------------------------------- */
static inline void *_tsc_xmalloc(size_t sz) {
    void *p = malloc(sz);
    if (!p) { fprintf(stderr, "panic[E403]: out of memory\n"); abort(); }
    return p;
}
static inline void *_tsc_xrealloc(void *ptr, size_t sz) {
    void *p = realloc(ptr, sz);
    if (!p) { fprintf(stderr, "panic[E403]: out of memory\n"); abort(); }
    return p;
}
/* Desktop: tsc_malloc/tsc_free count live blocks so tests can assert
 * leak-freedom via tsc_debug_live_heap(). Embedded keeps zero-cost macros. */
#ifndef TSC_EMBEDDED
static uint32_t _tsc_live_heap = 0;
static inline uint32_t tsc_debug_live_heap(void) { return _tsc_live_heap; }
/* #336: lifetime total of tsc_malloc calls — the stack fast-path tests
 * assert that a non-escaping staged callback env allocates NOTHING across
 * its statement. live_heap cannot discriminate: the heap env is released
 * before the after-probe either way, so the balance reads the same with
 * and without the fast path. Mirrors the live-block counter's shape. */
static uint32_t _tsc_total_allocs = 0;
static inline uint32_t tsc_debug_total_allocs(void) { return _tsc_total_allocs; }
static inline void *tsc_malloc(size_t sz) {
    void *p = _tsc_xmalloc(sz);
    _tsc_live_heap++;
    _tsc_total_allocs++;
    return p;
}
static inline void tsc_free(void *ptr) {
    free(ptr);
    if (ptr) _tsc_live_heap--;
}
#else
#define tsc_malloc(sz) _tsc_xmalloc(sz)
#endif

/* #394: array backing-store accounting, same shape as _tsc_live_heap —
 * lets matrix tests assert that owned array fields are actually freed
 * (tsc_debug_live_strings/arcs/heap cover the other resource kinds).
 * create macros allocate through _tsc_arr_data_alloc, free macros release
 * through _tsc_arr_data_free; push-realloc keeps the count (the buffer
 * persists, only its address may move). Embedded keeps zero-cost macros. */
#ifndef TSC_EMBEDDED
static uint32_t _tsc_live_array_buffers = 0;
static inline uint32_t tsc_debug_live_array_buffers(void) { return _tsc_live_array_buffers; }
static inline void *_tsc_arr_data_alloc(size_t sz) {
    void *p = _tsc_xmalloc(sz);
    /* #404: zero-fill the store — a `new T[n]` array is born with length == n
     * over untouched slots, and the first element write takes the replace
     * path (releasing the old slot): a garbage String/class field there is
     * UB. Zeroed slots make every element a safe default (release no-ops on
     * a zeroed String, X_free cascades through NULL fields). */
    if (sz > 0) memset(p, 0, sz);
    /* zero-capacity stores are never freed (every free site gates on
     * capacity > 0) — do not count them, the probe would report ghosts */
    if (sz > 0) _tsc_live_array_buffers++;
    return p;
}
static inline void _tsc_arr_data_free(void *ptr) {
    free(ptr);
    if (ptr) _tsc_live_array_buffers--;
}
/* Growth keeps the count for heap->heap realloc (the buffer persists, only
 * its address may move); NULL->allocation creates one live store. */
static inline void *_tsc_arr_data_realloc(void *ptr, size_t sz) {
    if (!ptr && sz > 0) _tsc_live_array_buffers++;
    return _tsc_xrealloc(ptr, sz);
}
#else
#define _tsc_arr_data_alloc(sz) _tsc_xmalloc(sz)
#define _tsc_arr_data_free(ptr) free(ptr)
#define _tsc_arr_data_realloc(ptr, sz) _tsc_xrealloc(ptr, sz)
#endif

/* -------------------------------------------------------------------------
 * #399 stage 3: Arena — bump allocator (Arena.new / reset / used).
 * Individual blocks are never freed: reset() rewinds the cursor and
 * abandons everything allocated since the last reset (design §4).
 * Desktop counts the malloc backing in tsc_debug_live_heap; embedded uses
 * the same fail-fast macros as every other allocation helper.
 * ----------------------------------------------------------------------- */
typedef struct {
    uint8_t *_start;
    size_t   _cursor;
    size_t   _cap;
} Arena;
static inline Arena tsc_arena_new(size_t cap) {
    Arena a = { (uint8_t *)tsc_malloc(cap), 0, cap };
    return a;
}
/* Static backing (allocator "static"): wrap a BSS buffer, no malloc. */
static inline Arena tsc_arena_at(void *buf, size_t cap) {
    Arena a = { (uint8_t *)buf, 0, cap };
    return a;
}
/* Bump with pointer-pair rounding — objects of any alignment may land here. */
static inline void *tsc_arena_alloc(Arena *a, size_t sz) {
    size_t align = 2 * sizeof(void *);
    size_t cursor = (a->_cursor + align - 1) & ~(align - 1);
    if (cursor + sz > a->_cap) {
        fprintf(stderr, "panic[E403]: arena out of memory\n");
        abort();
    }
    a->_cursor = cursor + sz;
    return a->_start + cursor;
}
static inline void tsc_arena_reset(Arena *a) { a->_cursor = 0; }
static inline size_t tsc_arena_used(const Arena *a) { return a->_cursor; }

/* -------------------------------------------------------------------------
 * String — immutable, ARC on desktop, rodata-only on embedded
 * ------------------------------------------------------------------------- */
#ifdef TSC_EMBEDDED
typedef struct {
    const char *data;
    size_t      length;
    size_t      capacity; /* 0 = rodata/PROGMEM, >0 = ring buffer (RAM) */
} String;
#ifdef __AVR__
#define STR_LIT(s) ((String){ .data = PSTR(s), .length = sizeof(s) - 1, .capacity = 0 })
#else
#define STR_LIT(s) ((String){ .data = (s), .length = sizeof(s) - 1, .capacity = 0 })
#endif
#define STR_LIT_RUNTIME(s) ((String){ .data = (s), .length = strlen(s), .capacity = 0 })
#ifndef TSC_STR_POOL_SIZE
#define TSC_STR_POOL_SIZE 256
#endif
static char _tsc_str_pool[TSC_STR_POOL_SIZE];
static size_t _tsc_str_pool_pos = 0;
static inline char *_tsc_str_alloc(size_t sz) {
    if (sz == 0) sz = 1;
    if (_tsc_str_pool_pos + sz > TSC_STR_POOL_SIZE) _tsc_str_pool_pos = 0;
    char *p = &_tsc_str_pool[_tsc_str_pool_pos];
    _tsc_str_pool_pos += sz;
    return p;
}
static inline String _tsc_str_make(const char *data, size_t len, size_t cap) {
    if (cap > 0) {
        char *buf = _tsc_str_alloc(len + 1);
        if (len > 0 && data) {
#ifdef __AVR__
            for (size_t i = 0; i < len; i++) buf[i] = data[i];
#else
            memcpy(buf, data, len);
#endif
        }
        buf[len] = '\0';
        return (String){ .data = buf, .length = len, .capacity = cap };
    }
    return (String){ .data = data, .length = len, .capacity = 0 };
}
#ifdef __AVR__
static inline String _tsc_str_to_ram(String s) {
    if (s.capacity > 0) return s;
    char *buf = _tsc_str_alloc(s.length + 1);
    for (size_t i = 0; i < s.length; i++) buf[i] = (char)pgm_read_byte(&s.data[i]);
    buf[s.length] = '\0';
    return (String){ .data = buf, .length = s.length, .capacity = s.length + 1 };
}
#endif
static inline void tsc_string_retain(String s) { (void)s; }
static inline void tsc_string_release(String s) { (void)s; }
#else
typedef struct {
    const char *data;
    size_t      length;
    size_t      capacity;   /* 0 = rodata (literal), >0 = heap */
    uint32_t   *_refcount;  /* NULL for rodata, heap-allocated counter for ARC */
} String;
#define STR_LIT(s) ((String){ .data = (s), .length = sizeof(s) - 1, .capacity = 0, ._refcount = NULL })
#define STR_LIT_RUNTIME(s) ((String){ .data = (s), .length = strlen(s), .capacity = 0, ._refcount = NULL })

/* Debug ARC balance: heap strings currently alive. Desktop only — AVR
   strings live in the static pool with no refcounts. Lets tests assert
   that owned strings (e.g. caught error payloads) are actually released. */
static uint32_t _tsc_live_strings = 0;
static inline uint32_t tsc_debug_live_strings(void) { return _tsc_live_strings; }

static inline String _tsc_str_make(const char *data, size_t len, size_t cap) {
    uint32_t *rc = NULL;
    if (cap > 0) { rc = (uint32_t*)_tsc_xmalloc(sizeof(uint32_t)); *rc = 1; _tsc_live_strings++; }
    return (String){ .data = data, .length = len, .capacity = cap, ._refcount = rc };
}
static inline void tsc_string_retain(String s) {
    if (s._refcount) (*s._refcount)++;
}
static inline void tsc_string_release(String s) {
    if (s._refcount) {
        if (--(*s._refcount) == 0) { free(s._refcount); free((void*)s.data); _tsc_live_strings--; }
    } else if (s.capacity > 0) {
        free((void*)s.data);
    }
}
#endif

/* Value-returning string clone for `s.clone()` / structuredClone(s) (#384):
   bumps the refcount (desktop ARC; no-op on AVR static pool) and hands the
   same handle back, so the destination owns its own stake. tsc_string_retain
   returns void and cannot be used in expression position. */
static inline String tsc_string_clone(String s) { tsc_string_retain(s); return s; }

/* -------------------------------------------------------------------------
 * TSC_STRING_GET_CHAR — PROGMEM-aware single-char read
 * On AVR, strings with capacity==0 are in PROGMEM (flash).
 * On desktop, all strings are in RAM — direct access.
 * Used by the compiler for s[i] string indexing.
 * ------------------------------------------------------------------------- */
#ifdef __AVR__
#define TSC_STRING_GET_CHAR(s, i) \
    ((s).capacity == 0 ? (char)pgm_read_byte(&(s).data[i]) : (s).data[i])
#else
#define TSC_STRING_GET_CHAR(s, i) ((s).data[i])
#endif

/* -------------------------------------------------------------------------
 * PROGMEM-aware string helpers (used by runtime string functions)
 * On AVR, reads from capacity==0 strings go through pgm_read_byte.
 * On desktop, these resolve to standard memcmp/memcpy.
 * ------------------------------------------------------------------------- */
static inline char _tsc_str_get(const String *s, size_t i) {
#ifdef __AVR__
    if (s->capacity == 0) return (char)pgm_read_byte(&s->data[i]);
#endif
    return (s->data[i]);
}

static inline void _tsc_str_copy_to(char *dst, const String *s, size_t off, size_t n) {
#ifdef __AVR__
    if (s->capacity == 0) {
        for (size_t _i = 0; _i < n; _i++) dst[_i] = (char)pgm_read_byte(&s->data[off + _i]);
        return;
    }
#endif
    memcpy(dst, s->data + off, n);
}

static inline bool _tsc_str_eq(String a, String b) {
    if (a.length != b.length) return false;
#ifdef __AVR__
    for (size_t _i = 0; _i < a.length; _i++) {
        if (_tsc_str_get(&a, _i) != _tsc_str_get(&b, _i)) return false;
    }
    return true;
#else
    return memcmp(a.data, b.data, a.length) == 0;
#endif
}

static inline ptrdiff_t _tsc_str_find(const String *s, const String *sub, size_t start) {
    if (sub->length == 0) return (ptrdiff_t)start;
    if (sub->length > s->length - start) return -1;
    for (size_t i = start; i <= s->length - sub->length; i++) {
        bool match = true;
        for (size_t j = 0; j < sub->length; j++) {
            if (_tsc_str_get(s, i + j) != _tsc_str_get(sub, j)) { match = false; break; }
        }
        if (match) return (ptrdiff_t)i;
    }
    return -1;
}

static inline ptrdiff_t _tsc_str_rfind(const String *s, const String *sub) {
    if (sub->length == 0) return (ptrdiff_t)s->length;
    if (sub->length > s->length) return -1;
    ptrdiff_t last = -1;
    for (size_t i = 0; i <= s->length - sub->length; i++) {
        bool match = true;
        for (size_t j = 0; j < sub->length; j++) {
            if (_tsc_str_get(s, i + j) != _tsc_str_get(sub, j)) { match = false; break; }
        }
        if (match) last = (ptrdiff_t)i;
    }
    return last;
}

static inline char *_tsc_str_malloc(size_t sz) {
#ifdef TSC_EMBEDDED
    return _tsc_str_alloc(sz);
#else
    return (char *)_tsc_xmalloc(sz);
#endif
}

/* -------------------------------------------------------------------------
 * tsc_closure — universal fat pointer for function values
 * All () => T parameters and variables use this type.
 * Env-forwarding convention: every .fn has signature ret(void *env, params...)
 * Plain functions: .env = NULL, .fn = (void*)fnAdapter (compiler-generated)
 * Closures with captures: .env = heap env struct, .fn = (void*)closureFn
 * ------------------------------------------------------------------------- */
typedef struct {
    void *env;
    void (*fn)(void);
} tsc_closure;

/* -------------------------------------------------------------------------
 * Closure env ARC — every compiler-generated env struct starts with this
 * header. Copies of a closure retain the env; scope exit releases it.
 * At refcount 0 the per-closure destroy fn drops the captured values and
 * the env block itself is freed here.
 * ------------------------------------------------------------------------- */
typedef struct tsc_env_hdr {
    int _refcount;
    void (*_destroy)(void *);
} tsc_env_hdr;

static inline void tsc_env_retain(void *env) {
    if (env) ((tsc_env_hdr *)env)->_refcount++;
}

/* -------------------------------------------------------------------------
 * Env storage. Desktop profiles: heap through the fail-fast wrappers.
 * TSC_EMBEDDED: static free-list pool over a fixed byte array — NOT a ring
 * buffer (freed blocks are reused, live blocks are never overwritten).
 * Codegen emits an #ifndef-wrapped default sized to the program's closures;
 * -DTSC_ENV_POOL_SIZE=<bytes> overrides it. Exhaustion is a loud panic.
 * Single-threaded contract (same as the rest of the runtime).
 * ------------------------------------------------------------------------- */
#ifdef TSC_EMBEDDED
#ifndef TSC_ENV_POOL_SIZE
#define TSC_ENV_POOL_SIZE 256
#endif
typedef struct _tsc_env_blk {
    size_t _size;                 /* payload bytes; valid while live and free */
    struct _tsc_env_blk *_next;   /* free-list link; valid only while free */
} _tsc_env_blk;
/* every block is a multiple of this, so block starts stay aligned */
#define _TSC_ENV_ALIGN ((size_t)sizeof(_tsc_env_blk))
static union {
    unsigned char _bytes[TSC_ENV_POOL_SIZE];
    _tsc_env_blk _blk;
    unsigned long _ul;
} _tsc_env_pool_u;
static _tsc_env_blk *_tsc_env_free_head = NULL;
static int _tsc_env_pool_ready = 0;
static size_t _tsc_env_pool_used = 0;

static void _tsc_env_pool_init(void) {
    size_t usable = ((size_t)TSC_ENV_POOL_SIZE / _TSC_ENV_ALIGN) * _TSC_ENV_ALIGN;
    _tsc_env_blk *b = (_tsc_env_blk *)_tsc_env_pool_u._bytes;
    b->_size = usable - sizeof(_tsc_env_blk);
    b->_next = NULL;
    _tsc_env_free_head = b;
    _tsc_env_pool_ready = 1;
}

static void *tsc_env_alloc(size_t sz) {
    if (!_tsc_env_pool_ready) _tsc_env_pool_init();
    size_t need = (sz + _TSC_ENV_ALIGN - 1) / _TSC_ENV_ALIGN * _TSC_ENV_ALIGN;
    _tsc_env_blk *prev = NULL;
    for (_tsc_env_blk *b = _tsc_env_free_head; b; prev = b, b = b->_next) {
        if (b->_size < need) continue;
        /* split when the remainder can host a header + one aligned unit */
        if (b->_size >= need + sizeof(_tsc_env_blk) + _TSC_ENV_ALIGN) {
            _tsc_env_blk *rest = (_tsc_env_blk *)((unsigned char *)(b + 1) + need);
            rest->_size = b->_size - need - sizeof(_tsc_env_blk);
            rest->_next = b->_next;   /* keep the free list address-ordered */
            b->_next = rest;
            b->_size = need;
        }
        if (prev) prev->_next = b->_next; else _tsc_env_free_head = b->_next;
        _tsc_env_pool_used += b->_size;
        return (void *)(b + 1);
    }
    fprintf(stderr, "panic[E403]: env pool exhausted: need %lu bytes, %lu in use, pool %lu bytes; raise TSC_ENV_POOL_SIZE\n",
            (unsigned long)sz, (unsigned long)_tsc_env_pool_used, (unsigned long)TSC_ENV_POOL_SIZE);
    abort();
    return NULL;
}

static void tsc_env_dealloc(void *p) {
    if (!p) return;
    _tsc_env_blk *b = (_tsc_env_blk *)p - 1;
    _tsc_env_pool_used -= b->_size;
    /* address-ordered insert + coalesce with neighbours */
    _tsc_env_blk *prev = NULL;
    _tsc_env_blk *cur = _tsc_env_free_head;
    while (cur && (uintptr_t)cur < (uintptr_t)b) { prev = cur; cur = cur->_next; }
    b->_next = cur;
    if (prev) prev->_next = b; else _tsc_env_free_head = b;
    if (cur && (_tsc_env_blk *)((unsigned char *)b + sizeof(_tsc_env_blk) + b->_size) == cur) {
        b->_size += sizeof(_tsc_env_blk) + cur->_size;
        b->_next = cur->_next;
    }
    if (prev && (_tsc_env_blk *)((unsigned char *)prev + sizeof(_tsc_env_blk) + prev->_size) == b) {
        prev->_size += sizeof(_tsc_env_blk) + b->_size;
        prev->_next = b->_next;
    }
}
#else
#define tsc_env_alloc(sz) _tsc_xmalloc(sz)
/* #337: env blocks are born through the counting tsc_malloc on desktop
   profiles, but tsc_env_dealloc freed them with plain free() — the block
   never reached tsc_free's balance decrement, so every released closure
   env read as a phantom leak in tsc_debug_live_heap(). Free through
   tsc_free to keep the debug balance exact; the staged-env release
   contract tests witness leaks through tsc_debug_live_heap(). */
static inline void tsc_env_dealloc(void *p) { tsc_free(p); }
#endif

static inline void tsc_env_release(void *env) {
    if (!env) return;
    tsc_env_hdr *h = (tsc_env_hdr *)env;
    if (--h->_refcount == 0) {
        h->_destroy(env);
        tsc_env_dealloc(h);
    }
}

/* -------------------------------------------------------------------------
 * Error (stub — proper heap allocation added in Phase 3)
 * ------------------------------------------------------------------------- */
typedef struct TscError {
    String message;
} TscError;

typedef struct MathError {
    String message;
    const char* operation;
} MathError;

/* -------------------------------------------------------------------------
 * performance.now() — milliseconds since program start
 * _tsc_t0 is set in TSC_INIT() which the compiler inserts at top of main()
 * ------------------------------------------------------------------------- */
static double _tsc_t0 = 0.0;

#if defined(TSC_NES)
/* NES (#329): no RTC — the clock is the frame counter. _tsc_init warms the
 * PPU up (2 VBlanks, the canonical NES start sequence); _tsc_frame is then
 * incremented from the game's NMI handler (~60Hz). PPU_* come from
 * runtime_nes.h, which declares the hardware before including this core. */
static volatile uint16_t _tsc_frame = 0;
static inline void _tsc_init(void) {
    PPU_CTRL = 0x00;
    PPU_MASK = 0x00;
    while (!(PPU_STATUS & 0x80)) {}
    while (!(PPU_STATUS & 0x80)) {}
}
static inline double tsc_performance_now(void) {
    return (double)_tsc_frame * (1000.0 / 60.0); /* ~16.67ms per frame */
}
#elif defined(_WIN32)
static LARGE_INTEGER _tsc_qpc_freq;
static LARGE_INTEGER _tsc_qpc_start;

static inline void _tsc_init(void) {
    QueryPerformanceFrequency(&_tsc_qpc_freq);
    QueryPerformanceCounter(&_tsc_qpc_start);
}

static inline double tsc_performance_now(void) {
    LARGE_INTEGER now;
    QueryPerformanceCounter(&now);
    return (double)(now.QuadPart - _tsc_qpc_start.QuadPart) * 1000.0 / (double)_tsc_qpc_freq.QuadPart;
}
#elif !defined(TSC_NO_POSIX)
static inline void _tsc_init(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    _tsc_t0 = (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1.0e6;
}

static inline double tsc_performance_now(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1.0e6 - _tsc_t0;
}
#else
static inline void _tsc_init(void) {}

static inline double tsc_performance_now(void) { return 0.0; }
#endif

/* performance.mark / performance.measure */
typedef struct { String name; double duration; double startTime; } TscPerfEntry;
#define TSC_PERF_MARKS_MAX 16
typedef struct { String name; double ts; } _TscPerfMark;
static _TscPerfMark _tsc_perf_marks[TSC_PERF_MARKS_MAX];
static size_t _tsc_perf_mark_count = 0;
static inline void tsc_performance_mark(String name) {
    double ts = tsc_performance_now();
    for (size_t _i = 0; _i < _tsc_perf_mark_count; _i++) {
        if (_tsc_str_eq(_tsc_perf_marks[_i].name, name))
            { _tsc_perf_marks[_i].ts = ts; return; }
    }
    if (_tsc_perf_mark_count < TSC_PERF_MARKS_MAX)
        _tsc_perf_marks[_tsc_perf_mark_count++] = (_TscPerfMark){name, ts};
}
static inline double _tsc_perf_get_mark(String name) {
    for (size_t _i = 0; _i < _tsc_perf_mark_count; _i++) {
        if (_tsc_str_eq(_tsc_perf_marks[_i].name, name))
            return _tsc_perf_marks[_i].ts;
    }
    return 0.0;
}
static inline TscPerfEntry tsc_performance_measure(String name, String startMark, String endMark) {
    double _st = _tsc_perf_get_mark(startMark);
    double _en = _tsc_perf_get_mark(endMark);
    return (TscPerfEntry){name, _en - _st, _st};
}

/* Console UART init — hardware UART setup on embedded targets. The stdout/
 * stderr FILE binding stays (PLAN-IO 7.1): it serves *user* calls to printf
 * and stdio from std/libc. The runtime's own emission goes through the
 * tsc_out and tsc_err Writer family below (PLAN-IO 7.2, #326). */
#ifdef TSC_CONSOLE_UART
#ifndef TSC_CONSOLE_BAUD
#define TSC_CONSOLE_BAUD 9600
#endif
#ifndef F_CPU
#define F_CPU 16000000UL
#endif

#ifdef __AVR__
static int _tsc_uart_putchar(char c, FILE *stream) {
    (void)stream;
    if (c == 10) _tsc_uart_putchar(13, stream);
    while (!(UCSR0A & (1 << UDRE0)));
    UDR0 = c;
    return 0;
}
static FILE _tsc_uartout = FDEV_SETUP_STREAM(_tsc_uart_putchar, NULL, _FDEV_SETUP_WRITE);
static inline void _tsc_console_init(void) {
    uint16_t ubrr = (uint16_t)(F_CPU / 16 / TSC_CONSOLE_BAUD - 1);
    UBRR0H = (uint8_t)(ubrr >> 8);
    UBRR0L = (uint8_t)(ubrr);
    UCSR0B = (1<<RXEN0) | (1<<TXEN0);
    UCSR0C = (1<<UCSZ01) | (1<<UCSZ00);
    stdout = &_tsc_uartout;
    stderr = &_tsc_uartout;
}
#else
static inline void _tsc_console_init(void) {}
#endif
#else
static inline void _tsc_console_init(void) {}
#endif

/* Compiler inserts this at the top of main() */
#define TSC_INIT() do { _tsc_init(); _tsc_console_init(); } while(0)

/* -------------------------------------------------------------------------
 * Date — legacy JS-compatible date/time type (ms since Unix epoch)
 * ------------------------------------------------------------------------- */
typedef struct { int64_t ms; } Date;

/* Portable UTC mktime (_tsc_timegm is POSIX extension, not on Windows) */
static inline time_t _tsc_timegm(struct tm *tm) {
    /* Days per month (non-leap) */
    static const int _dpm[] = {31,28,31,30,31,30,31,31,30,31,30,31};
    int y = tm->tm_year + 1900, m = tm->tm_mon + 1, d = tm->tm_mday;
    /* Normalize month */
    while (m > 12) { m -= 12; y++; }
    while (m < 1)  { m += 12; y--; }
    /* Days since epoch via formula */
    long days = 0;
    int yy;
    for (yy = 1970; yy < y; yy++)
        days += (yy%4==0 && (yy%100!=0 || yy%400==0)) ? 366 : 365;
    for (int mm = 1; mm < m; mm++) {
        days += _dpm[mm-1];
        if (mm == 2 && (y%4==0 && (y%100!=0 || y%400==0))) days++;
    }
    days += d - 1;
    return (time_t)(days * 86400LL + tm->tm_hour * 3600LL + tm->tm_min * 60LL + tm->tm_sec);
}

static inline Date tsc_date_from_ms(int64_t ms) { return (Date){ ms }; }

static inline int64_t tsc_date_now(void) {
#ifdef _WIN32
    FILETIME ft;
    GetSystemTimeAsFileTime(&ft);
    ULARGE_INTEGER uli;
    uli.LowPart = ft.dwLowDateTime;
    uli.HighPart = ft.dwHighDateTime;
    return (int64_t)((uli.QuadPart - 116444736000000000ULL) / 10000ULL);
#elif !defined(TSC_EMBEDDED)
    struct timespec _ts;
    clock_gettime(CLOCK_REALTIME, &_ts);
    return (int64_t)_ts.tv_sec * 1000LL + (int64_t)_ts.tv_nsec / 1000000LL;
#else
    return 0LL;
#endif
}

static inline int32_t tsc_date_get_full_year(Date d) {
    time_t t = (time_t)(d.ms / 1000); struct tm *tm = gmtime(&t); return tm->tm_year + 1900; }
static inline int32_t tsc_date_get_month(Date d) {
    time_t t = (time_t)(d.ms / 1000); struct tm *tm = gmtime(&t); return tm->tm_mon; }
static inline int32_t tsc_date_get_date(Date d) {
    time_t t = (time_t)(d.ms / 1000); struct tm *tm = gmtime(&t); return tm->tm_mday; }
static inline int32_t tsc_date_get_day(Date d) {
    time_t t = (time_t)(d.ms / 1000); struct tm *tm = gmtime(&t); return tm->tm_wday; }
static inline int32_t tsc_date_get_hours(Date d) {
    time_t t = (time_t)(d.ms / 1000); struct tm *tm = gmtime(&t); return tm->tm_hour; }
static inline int32_t tsc_date_get_minutes(Date d) {
    time_t t = (time_t)(d.ms / 1000); struct tm *tm = gmtime(&t); return tm->tm_min; }
static inline int32_t tsc_date_get_seconds(Date d) {
    time_t t = (time_t)(d.ms / 1000); struct tm *tm = gmtime(&t); return tm->tm_sec; }
static inline int32_t tsc_date_get_milliseconds(Date d) { return (int32_t)(d.ms % 1000); }
static inline int64_t tsc_date_get_time(Date d) { return d.ms; }
static inline int32_t tsc_date_get_timezone_offset(Date d) {
    (void)d;
    time_t now = time(NULL);
    struct tm *gmt = gmtime(&now);
    time_t gmt_t = mktime(gmt);
    struct tm *loc = localtime(&now);
    time_t loc_t = mktime(loc);
    return (int32_t)((gmt_t - loc_t) / 60);
}

static inline void tsc_date_set_full_year(Date *d, int32_t y) {
    time_t t = (time_t)(d->ms / 1000); struct tm tm = *gmtime(&t);
    tm.tm_year = y - 1900; d->ms = (int64_t)_tsc_timegm(&tm) * 1000LL + d->ms % 1000; }
static inline void tsc_date_set_month(Date *d, int32_t m) {
    time_t t = (time_t)(d->ms / 1000); struct tm tm = *gmtime(&t);
    tm.tm_mon = m; d->ms = (int64_t)_tsc_timegm(&tm) * 1000LL + d->ms % 1000; }
static inline void tsc_date_set_date(Date *d, int32_t day) {
    time_t t = (time_t)(d->ms / 1000); struct tm tm = *gmtime(&t);
    tm.tm_mday = day; d->ms = (int64_t)_tsc_timegm(&tm) * 1000LL + d->ms % 1000; }
static inline void tsc_date_set_hours(Date *d, int32_t h) {
    time_t t = (time_t)(d->ms / 1000); struct tm tm = *gmtime(&t);
    tm.tm_hour = h; d->ms = (int64_t)_tsc_timegm(&tm) * 1000LL + d->ms % 1000; }
static inline void tsc_date_set_minutes(Date *d, int32_t m) {
    time_t t = (time_t)(d->ms / 1000); struct tm tm = *gmtime(&t);
    tm.tm_min = m; d->ms = (int64_t)_tsc_timegm(&tm) * 1000LL + d->ms % 1000; }
static inline void tsc_date_set_seconds(Date *d, int32_t s) {
    time_t t = (time_t)(d->ms / 1000); struct tm tm = *gmtime(&t);
    tm.tm_sec = s; d->ms = (int64_t)_tsc_timegm(&tm) * 1000LL + d->ms % 1000; }
static inline void tsc_date_set_milliseconds(Date *d, int32_t ms) {
    d->ms = (d->ms / 1000) * 1000LL + (int64_t)ms; }
static inline void tsc_date_set_time(Date *d, int64_t ms) { d->ms = ms; }

static inline String tsc_date_to_iso_string(Date d) {
    time_t t = (time_t)(d.ms / 1000);
    struct tm *tm = gmtime(&t);
    char *buf = (char *)_tsc_xmalloc(32);
    int ms = (int)(d.ms % 1000);
    if (ms < 0) ms += 1000;
    snprintf(buf, 32, "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ",
             tm->tm_year + 1900, tm->tm_mon + 1, tm->tm_mday,
             tm->tm_hour, tm->tm_min, tm->tm_sec, ms);
    return _tsc_str_make(buf, (size_t)strlen(buf), (size_t)strlen(buf) + 1);
}

static inline String tsc_date_to_date_string(Date d) {
    static const char *days[] = {"Sun","Mon","Tue","Wed","Thu","Fri","Sat"};
    static const char *months[] = {"Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"};
    time_t t = (time_t)(d.ms / 1000); struct tm *tm = gmtime(&t);
    char *buf = (char *)_tsc_xmalloc(32);
    snprintf(buf, 32, "%s %s %02d %04d", days[tm->tm_wday], months[tm->tm_mon], tm->tm_mday, tm->tm_year + 1900);
    return _tsc_str_make(buf, (size_t)strlen(buf), (size_t)strlen(buf) + 1);
}

static inline String tsc_date_to_time_string(Date d) {
    time_t t = (time_t)(d.ms / 1000); struct tm *tm = gmtime(&t);
    static const char *days[] = {"Sun","Mon","Tue","Wed","Thu","Fri","Sat"};
    char *buf = (char *)_tsc_xmalloc(32);
    snprintf(buf, 32, "%s %02d:%02d:%02d GMT+0000",
             days[tm->tm_wday], tm->tm_hour, tm->tm_min, tm->tm_sec);
    return _tsc_str_make(buf, (size_t)strlen(buf), (size_t)strlen(buf) + 1);
}

static inline String tsc_date_to_locale_date_string(Date d) {
    time_t t = (time_t)(d.ms / 1000); struct tm *tm = gmtime(&t);
    char *buf = (char *)_tsc_xmalloc(32);
    snprintf(buf, 32, "%04d-%02d-%02d", tm->tm_year + 1900, tm->tm_mon + 1, tm->tm_mday);
    return _tsc_str_make(buf, (size_t)strlen(buf), (size_t)strlen(buf) + 1);
}

static inline String tsc_date_to_locale_time_string(Date d) {
    time_t t = (time_t)(d.ms / 1000); struct tm *tm = gmtime(&t);
    char *buf = (char *)_tsc_xmalloc(16);
    snprintf(buf, 16, "%02d:%02d:%02d", tm->tm_hour, tm->tm_min, tm->tm_sec);
    return _tsc_str_make(buf, (size_t)strlen(buf), (size_t)strlen(buf) + 1);
}

static inline String tsc_date_to_locale_string(Date d) {
    time_t t = (time_t)(d.ms / 1000); struct tm *tm = gmtime(&t);
    char *buf = (char *)_tsc_xmalloc(32);
    snprintf(buf, 32, "%04d-%02d-%02d %02d:%02d:%02d",
             tm->tm_year + 1900, tm->tm_mon + 1, tm->tm_mday,
             tm->tm_hour, tm->tm_min, tm->tm_sec);
    return _tsc_str_make(buf, (size_t)strlen(buf), (size_t)strlen(buf) + 1);
}

static inline String tsc_date_to_string(Date d) {
    time_t t = (time_t)(d.ms / 1000); struct tm *tm = gmtime(&t);
    static const char *days[] = {"Sun","Mon","Tue","Wed","Thu","Fri","Sat"};
    static const char *months[] = {"Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"};
    char *buf = (char *)_tsc_xmalloc(64);
    snprintf(buf, 64, "%s %s %02d %04d %02d:%02d:%02d GMT+0000",
             days[tm->tm_wday], months[tm->tm_mon], tm->tm_mday,
             tm->tm_year + 1900, tm->tm_hour, tm->tm_min, tm->tm_sec);
    return _tsc_str_make(buf, (size_t)strlen(buf), (size_t)strlen(buf) + 1);
}

/* console.time/timeEnd/trace moved below the tsc_err_* family (#326):
 * diagnostics emit through the bound err Writer, printf-free. */

/* -------------------------------------------------------------------------
 * TscRandom — xorshift64 PRNG
 * ------------------------------------------------------------------------- */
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
static inline TscRandom tsc_random_default(void) {
#ifdef _WIN32
    LARGE_INTEGER counter;
    QueryPerformanceCounter(&counter);
    uint64_t seed = (uint64_t)counter.QuadPart;
    if (seed == 0) seed = 1;
    return (TscRandom){ seed };
#elif !defined(TSC_NO_POSIX)
    struct timespec _ts;
    clock_gettime(CLOCK_MONOTONIC, &_ts);
    uint64_t seed = (uint64_t)_ts.tv_nsec ^ ((uint64_t)_ts.tv_sec << 32);
    if (seed == 0) seed = 1;
    return (TscRandom){ seed };
#else
    return (TscRandom){ 12345 };
#endif
}

/* -------------------------------------------------------------------------
 * String utilities
 * ------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------
 * ARC — Atomic Reference Counting
 * All Arc<T> structs have int32_t _refcount as their first field.
 * Weak<T> structs also have int32_t _weakcount as their second field.
 * tsc_arc_alloc sets _refcount = 1; all other fields are zero-initialized.
 * ------------------------------------------------------------------------- */

/* Debug ARC balance: Arc allocations currently alive. Mirrors
   tsc_debug_live_strings: lets tests assert that Arc references extracted
   from Result value slots are actually released (#370). */
static uint32_t _tsc_live_arcs = 0;
static inline uint32_t tsc_debug_live_arcs(void) { return _tsc_live_arcs; }

static inline void *_tsc_arc_alloc(size_t sz) {
    int32_t *p = (int32_t *)calloc(1, sz);
    if (p) { p[0] = 1; _tsc_live_arcs++; }
    return (void *)p;
}
#define tsc_arc_alloc(sz) _tsc_arc_alloc(sz)
#define tsc_arc_retain(ptr) ((ptr)->_refcount++, (ptr))
#define tsc_arc_release(ptr) do { \
    --(ptr)->_refcount; \
    if ((ptr)->_refcount <= 0 && (ptr)->_weakcount <= 0) { _tsc_live_arcs--; free(ptr); } \
} while(0)
#define tsc_weak_create(ptr) ((ptr)->_weakcount++, (ptr))
#define tsc_weak_upgrade(ptr) ((ptr)->_refcount > 0 ? ((ptr)->_refcount++, (ptr)) : NULL)
#define tsc_weak_release(ptr) do { \
    if (ptr) { \
        --(ptr)->_weakcount; \
        if ((ptr)->_weakcount <= 0 && (ptr)->_refcount <= 0) { _tsc_live_arcs--; free(ptr); } \
    } \
} while(0)

/* Optional byte (for string.at()) */
typedef struct { bool has_value; uint8_t value; } opt_u8;

/* string.at(idx): negative indices count from end; returns opt_u8 */
static inline opt_u8 tsc_string_at(String s, int32_t idx) {
    int32_t len = (int32_t)s.length;
    if (idx < 0) idx += len;
    if (idx < 0 || idx >= len) return (opt_u8){ false, 0 };
    return (opt_u8){ true, (uint8_t)(unsigned char)_tsc_str_get(&s, (size_t)idx) };
}

/* -------------------------------------------------------------------------
 * TscMap — simple array-backed string→value map (up to 64 entries)
 * ------------------------------------------------------------------------- */
#define TSC_MAP_CAP 64

#define TSC_MAP_DECL(K, V, SUFFIX) \
typedef struct { K _keys[TSC_MAP_CAP]; V _vals[TSC_MAP_CAP]; size_t size; } TscMap_##SUFFIX; \
static inline TscMap_##SUFFIX tsc_map_create_##SUFFIX(void) { \
    TscMap_##SUFFIX m; m.size = 0; return m; } \
static inline void tsc_map_set_##SUFFIX(TscMap_##SUFFIX *m, K key, V val) { \
    for (size_t _i = 0; _i < m->size; _i++) { \
        if (_tsc_str_eq(m->_keys[_i], key)) { \
            m->_vals[_i] = val; return; } } \
    if (m->size < TSC_MAP_CAP) { m->_keys[m->size] = key; m->_vals[m->size] = val; m->size++; } } \
static inline bool tsc_map_has_##SUFFIX(const TscMap_##SUFFIX *m, K key) { \
    for (size_t _i = 0; _i < m->size; _i++) { \
        if (_tsc_str_eq(m->_keys[_i], key)) \
            return true; } \
    return false; } \
static inline void tsc_map_delete_impl_##SUFFIX(TscMap_##SUFFIX *m, K key) { \
    for (size_t _i = 0; _i < m->size; _i++) { \
        if (_tsc_str_eq(m->_keys[_i], key)) { \
            memmove(&m->_keys[_i], &m->_keys[_i+1], (m->size-_i-1)*sizeof(K)); \
            memmove(&m->_vals[_i], &m->_vals[_i+1], (m->size-_i-1)*sizeof(V)); \
            m->size--; return; } } } \
static inline void tsc_map_clear_##SUFFIX(TscMap_##SUFFIX *m) { m->size = 0; }

/* get returns opt_V — expanded at call site where opt_V is already typedef'd */
#define tsc_map_get_string_i32(_m_, _key_) ({ \
    const TscMap_string_i32 *_mm_ = (_m_); \
    String _kk_ = (_key_); \
    int32_t _vv_ = 0; bool _ff_ = false; \
    for (size_t _ii_ = 0; _ii_ < _mm_->size; _ii_++) { \
        if (_tsc_str_eq(_mm_->_keys[_ii_], _kk_)) \
            { _vv_ = _mm_->_vals[_ii_]; _ff_ = true; break; } \
    } \
    (opt_i32){ _ff_, _vv_ }; \
})

#define tsc_map_get_ref_string_i32(_m_, _key_) ({ \
    const TscMap_string_i32 *_mm_ = (_m_); \
    String _kk_ = (_key_); \
    int32_t *_vp_ = NULL; \
    for (size_t _ii_ = 0; _ii_ < _mm_->size; _ii_++) { \
        if (_tsc_str_eq(_mm_->_keys[_ii_], _kk_)) \
            { _vp_ = (int32_t *)&_mm_->_vals[_ii_]; break; } \
    } \
    (opt_ref_i32){ _vp_ != NULL, _vp_ }; \
})

/* delete returns bool (true if key was present and removed) */
#define tsc_map_delete_string_i32(_m_, _key_) ({ \
    TscMap_string_i32 *_mm_ = (_m_); \
    String _kk_ = (_key_); \
    bool _ff_ = false; \
    for (size_t _ii_ = 0; _ii_ < _mm_->size; _ii_++) { \
        if (_tsc_str_eq(_mm_->_keys[_ii_], _kk_)) { \
            _ff_ = true; \
            memmove(&_mm_->_keys[_ii_], &_mm_->_keys[_ii_+1], (_mm_->size-_ii_-1)*sizeof(String)); \
            memmove(&_mm_->_vals[_ii_], &_mm_->_vals[_ii_+1], (_mm_->size-_ii_-1)*sizeof(int32_t)); \
            _mm_->size--; break; } } \
    _ff_; \
})

TSC_MAP_DECL(String, int32_t, string_i32)

/* free is a no-op for flat-array maps (no heap allocation) */
#define tsc_map_free_string_i32(m) ((void)(m))

TSC_MAP_DECL(String, String, string_string)

#define tsc_map_get_string_string(_m_, _key_) ({ \
    const TscMap_string_string *_mm_ = (_m_); \
    String _kk_ = (_key_); \
    String _vv_ = _tsc_str_make(NULL, 0, 0); bool _ff_ = false; \
    for (size_t _ii_ = 0; _ii_ < _mm_->size; _ii_++) { \
        if (_tsc_str_eq(_mm_->_keys[_ii_], _kk_)) \
            { _vv_ = _mm_->_vals[_ii_]; _ff_ = true; break; } \
    } \
    (opt_string){ _ff_, _vv_ }; \
})

#define tsc_map_get_ref_string_string(_m_, _key_) ({ \
    const TscMap_string_string *_mm_ = (_m_); \
    String _kk_ = (_key_); \
    String *_vp_ = NULL; \
    for (size_t _ii_ = 0; _ii_ < _mm_->size; _ii_++) { \
        if (_tsc_str_eq(_mm_->_keys[_ii_], _kk_)) \
            { _vp_ = (String *)&_mm_->_vals[_ii_]; break; } \
    } \
    (opt_ref_string){ _vp_ != NULL, _vp_ }; \
})

#define tsc_map_delete_string_string(_m_, _key_) ({ \
    TscMap_string_string *_mm_ = (_m_); \
    String _kk_ = (_key_); \
    bool _ff_ = false; \
    for (size_t _ii_ = 0; _ii_ < _mm_->size; _ii_++) { \
        if (_tsc_str_eq(_mm_->_keys[_ii_], _kk_)) { \
            _ff_ = true; \
            memmove(&_mm_->_keys[_ii_], &_mm_->_keys[_ii_+1], (_mm_->size-_ii_-1)*sizeof(String)); \
            memmove(&_mm_->_vals[_ii_], &_mm_->_vals[_ii_+1], (_mm_->size-_ii_-1)*sizeof(String)); \
            _mm_->size--; break; } } \
    _ff_; \
})

#define tsc_map_free_string_string(m) ((void)(m))

/* -------------------------------------------------------------------------
 * Map.groupBy / Object.groupBy — group array elements by key into Map<K, T[]>
 * Struct typedef (TscMap_string_array_<T>) emitted by codegen.
 * ------------------------------------------------------------------------- */

#define tsc_map_group_by_i32(_arr_, _fn_) ({ \
    Array_i32 _a_ = (_arr_); \
    TscMap_string_array_i32 _r_; _r_.size = 0; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { \
        String _k_ = (_fn_)(_a_.data[_i_]); \
        size_t _ki_ = 0; bool _found_ = false; \
        for (; _ki_ < _r_.size; _ki_++) { \
            if (_tsc_str_eq(_r_._keys[_ki_], _k_)) { _found_ = true; break; } \
        } \
        if (!_found_) { \
            _ki_ = _r_.size; \
            _r_._keys[_ki_] = _k_; \
            _r_._vals[_ki_].data = (int32_t*)_tsc_arr_data_alloc(4 * sizeof(int32_t)); \
            _r_._vals[_ki_].length = 0; _r_._vals[_ki_].capacity = 4; \
            _r_.size++; \
        } \
        Array_i32 *_slot_ = &_r_._vals[_ki_]; \
        if (_slot_->length >= _slot_->capacity) { \
            _slot_->capacity *= 2; \
            _slot_->data = (int32_t*)_tsc_arr_data_realloc(_slot_->data, _slot_->capacity * sizeof(int32_t)); } \
        _slot_->data[_slot_->length++] = _a_.data[_i_]; \
    } \
    _r_; })

#define tsc_map_group_by_string(_arr_, _fn_) ({ \
    Array_string _a_ = (_arr_); \
    TscMap_string_array_string _r_; _r_.size = 0; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { \
        String _k_ = (_fn_)(&_a_.data[_i_]); \
        size_t _ki_ = 0; bool _found_ = false; \
        for (; _ki_ < _r_.size; _ki_++) { \
            if (_tsc_str_eq(_r_._keys[_ki_], _k_)) { _found_ = true; break; } \
        } \
        if (!_found_) { \
            _ki_ = _r_.size; \
            _r_._keys[_ki_] = _k_; \
            _r_._vals[_ki_].data = (String*)_tsc_arr_data_alloc(4 * sizeof(String)); \
            _r_._vals[_ki_].length = 0; _r_._vals[_ki_].capacity = 4; \
            _r_.size++; \
        } \
        Array_string *_slot_ = &_r_._vals[_ki_]; \
        if (_slot_->length >= _slot_->capacity) { \
            _slot_->capacity *= 2; \
            _slot_->data = (String*)_tsc_arr_data_realloc(_slot_->data, _slot_->capacity * sizeof(String)); } \
        _slot_->data[_slot_->length++] = _a_.data[_i_]; \
    } \
    _r_; })

/* -------------------------------------------------------------------------
 * TscSet — simple array-backed set (up to 64 entries)
 * ------------------------------------------------------------------------- */
#define TSC_SET_CAP 64

/* Primitive-type set: element comparison via == */
#define TSC_SET_DECL_PRIM(T, SUFFIX) \
typedef struct { T _vals[TSC_SET_CAP]; size_t size; } TscSet_##SUFFIX; \
static inline TscSet_##SUFFIX tsc_set_create_##SUFFIX(void) { \
    TscSet_##SUFFIX _s; _s.size = 0; return _s; } \
static inline void tsc_set_add_##SUFFIX(TscSet_##SUFFIX *_s, T val) { \
    for (size_t _i = 0; _i < _s->size; _i++) if (_s->_vals[_i] == val) return; \
    if (_s->size < TSC_SET_CAP) _s->_vals[_s->size++] = val; } \
static inline bool tsc_set_has_##SUFFIX(const TscSet_##SUFFIX *_s, T val) { \
    for (size_t _i = 0; _i < _s->size; _i++) if (_s->_vals[_i] == val) return true; \
    return false; } \
static inline void tsc_set_clear_##SUFFIX(TscSet_##SUFFIX *_s) { _s->size = 0; }

#define tsc_set_delete_i32(_s_, _val_) ({ \
    TscSet_i32 *__s__ = (_s_); int32_t __v__ = (_val_); \
    bool __ok__ = false; \
    for (size_t __i__ = 0; __i__ < __s__->size; __i__++) { \
        if (__s__->_vals[__i__] == __v__) { \
            __ok__ = true; \
            memmove(&__s__->_vals[__i__], &__s__->_vals[__i__+1], (__s__->size-__i__-1)*sizeof(int32_t)); \
            __s__->size--; break; } } \
    __ok__; })
#define tsc_set_delete_i64(_s_, _val_) ({ \
    TscSet_i64 *__s__ = (_s_); int64_t __v__ = (_val_); \
    bool __ok__ = false; \
    for (size_t __i__ = 0; __i__ < __s__->size; __i__++) { \
        if (__s__->_vals[__i__] == __v__) { \
            __ok__ = true; \
            memmove(&__s__->_vals[__i__], &__s__->_vals[__i__+1], (__s__->size-__i__-1)*sizeof(int64_t)); \
            __s__->size--; break; } } \
    __ok__; })
#define tsc_set_delete_u8(_s_, _val_) ({ \
    TscSet_u8 *__s__ = (_s_); uint8_t __v__ = (_val_); \
    bool __ok__ = false; \
    for (size_t __i__ = 0; __i__ < __s__->size; __i__++) { \
        if (__s__->_vals[__i__] == __v__) { \
            __ok__ = true; \
            memmove(&__s__->_vals[__i__], &__s__->_vals[__i__+1], (__s__->size-__i__-1)*sizeof(uint8_t)); \
            __s__->size--; break; } } \
    __ok__; })
#define tsc_set_delete_u16(_s_, _val_) ({ \
    TscSet_u16 *__s__ = (_s_); uint16_t __v__ = (_val_); \
    bool __ok__ = false; \
    for (size_t __i__ = 0; __i__ < __s__->size; __i__++) { \
        if (__s__->_vals[__i__] == __v__) { \
            __ok__ = true; \
            memmove(&__s__->_vals[__i__], &__s__->_vals[__i__+1], (__s__->size-__i__-1)*sizeof(uint16_t)); \
            __s__->size--; break; } } \
    __ok__; })
#define tsc_set_delete_u32(_s_, _val_) ({ \
    TscSet_u32 *__s__ = (_s_); uint32_t __v__ = (_val_); \
    bool __ok__ = false; \
    for (size_t __i__ = 0; __i__ < __s__->size; __i__++) { \
        if (__s__->_vals[__i__] == __v__) { \
            __ok__ = true; \
            memmove(&__s__->_vals[__i__], &__s__->_vals[__i__+1], (__s__->size-__i__-1)*sizeof(uint32_t)); \
            __s__->size--; break; } } \
    __ok__; })
#define tsc_set_delete_u64(_s_, _val_) ({ \
    TscSet_u64 *__s__ = (_s_); uint64_t __v__ = (_val_); \
    bool __ok__ = false; \
    for (size_t __i__ = 0; __i__ < __s__->size; __i__++) { \
        if (__s__->_vals[__i__] == __v__) { \
            __ok__ = true; \
            memmove(&__s__->_vals[__i__], &__s__->_vals[__i__+1], (__s__->size-__i__-1)*sizeof(uint64_t)); \
            __s__->size--; break; } } \
    __ok__; })
#define tsc_set_delete_f32(_s_, _val_) ({ \
    TscSet_f32 *__s__ = (_s_); float __v__ = (_val_); \
    bool __ok__ = false; \
    for (size_t __i__ = 0; __i__ < __s__->size; __i__++) { \
        if (__s__->_vals[__i__] == __v__) { \
            __ok__ = true; \
            memmove(&__s__->_vals[__i__], &__s__->_vals[__i__+1], (__s__->size-__i__-1)*sizeof(float)); \
            __s__->size--; break; } } \
    __ok__; })
#define tsc_set_delete_f64(_s_, _val_) ({ \
    TscSet_f64 *__s__ = (_s_); double __v__ = (_val_); \
    bool __ok__ = false; \
    for (size_t __i__ = 0; __i__ < __s__->size; __i__++) { \
        if (__s__->_vals[__i__] == __v__) { \
            __ok__ = true; \
            memmove(&__s__->_vals[__i__], &__s__->_vals[__i__+1], (__s__->size-__i__-1)*sizeof(double)); \
            __s__->size--; break; } } \
    __ok__; })
#define tsc_set_delete_bool(_s_, _val_) ({ \
    TscSet_bool *__s__ = (_s_); bool __v__ = (_val_); \
    bool __ok__ = false; \
    for (size_t __i__ = 0; __i__ < __s__->size; __i__++) { \
        if (__s__->_vals[__i__] == __v__) { \
            __ok__ = true; \
            memmove(&__s__->_vals[__i__], &__s__->_vals[__i__+1], (__s__->size-__i__-1)*sizeof(bool)); \
            __s__->size--; break; } } \
    __ok__; })

TSC_SET_DECL_PRIM(int8_t,   i8)
TSC_SET_DECL_PRIM(int16_t,  i16)
TSC_SET_DECL_PRIM(int32_t,  i32)
TSC_SET_DECL_PRIM(int64_t,  i64)
TSC_SET_DECL_PRIM(uint8_t,  u8)
TSC_SET_DECL_PRIM(uint16_t, u16)
TSC_SET_DECL_PRIM(uint32_t, u32)
TSC_SET_DECL_PRIM(uint64_t, u64)
TSC_SET_DECL_PRIM(float,    f32)
TSC_SET_DECL_PRIM(double,   f64)
TSC_SET_DECL_PRIM(bool,     bool)

/* String set: element comparison via memcmp */
typedef struct { String _vals[TSC_SET_CAP]; size_t size; } TscSet_string;
static inline TscSet_string tsc_set_create_string(void) {
    TscSet_string _s; _s.size = 0; return _s; }
static inline void tsc_set_add_string(TscSet_string *_s, String val) {
    for (size_t _i = 0; _i < _s->size; _i++)
        if (_tsc_str_eq(_s->_vals[_i], val)) return;
    if (_s->size < TSC_SET_CAP) _s->_vals[_s->size++] = val; }
static inline bool tsc_set_has_string(const TscSet_string *_s, String val) {
    for (size_t _i = 0; _i < _s->size; _i++)
        if (_tsc_str_eq(_s->_vals[_i], val)) return true;
    return false; }
#define tsc_set_delete_string(_s_, _val_) ({ \
    TscSet_string *__s__ = (_s_); String __v__ = (_val_); \
    bool __ok__ = false; \
    for (size_t __i__ = 0; __i__ < __s__->size; __i__++) { \
        if (_tsc_str_eq(__s__->_vals[__i__], __v__)) { \
            __ok__ = true; \
            memmove(&__s__->_vals[__i__], &__s__->_vals[__i__+1], (__s__->size-__i__-1)*sizeof(String)); \
            __s__->size--; break; } } \
    __ok__; })
static inline void tsc_set_clear_string(TscSet_string *_s) { _s->size = 0; }

#define tsc_set_for_each_i32(_s_, _fn_) do { \
    TscSet_i32 *__s__ = (_s_); \
    for (size_t __i__ = 0; __i__ < __s__->size; __i__++) (_fn_)(__s__->_vals[__i__]); \
} while(0)

#define tsc_set_for_each_string(_s_, _fn_) do { \
    TscSet_string *__s__ = (_s_); \
    for (size_t __i__ = 0; __i__ < __s__->size; __i__++) (_fn_)(__s__->_vals[__i__]); \
} while(0)

#define tsc_set_values_i32(_s_) ({ \
    TscSet_i32 __s__ = (_s_); \
    int32_t *__d__ = (int32_t*)_tsc_arr_data_alloc(__s__.size * sizeof(int32_t)); \
    memcpy(__d__, __s__._vals, __s__.size * sizeof(int32_t)); \
    (Array_i32){.data = __d__, .length = __s__.size, .capacity = __s__.size}; \
})

#define tsc_set_values_string(_s_) ({ \
    TscSet_string __s__ = (_s_); \
    String *__d__ = (String*)_tsc_arr_data_alloc(__s__.size * sizeof(String)); \
    for (size_t __i__ = 0; __i__ < __s__.size; __i__++) { __d__[__i__] = __s__._vals[__i__]; tsc_string_retain(__d__[__i__]); } \
    (Array_string){.data = __d__, .length = __s__.size, .capacity = __s__.size}; \
})

#define tsc_set_entries_i32(_s_) ({ \
    TscSet_i32 __s__ = (_s_); \
    Tuple_i32_i32 *__d__ = (Tuple_i32_i32*)_tsc_arr_data_alloc(__s__.size * sizeof(Tuple_i32_i32)); \
    for (size_t __i__ = 0; __i__ < __s__.size; __i__++) { __d__[__i__]._0 = __s__._vals[__i__]; __d__[__i__]._1 = __s__._vals[__i__]; } \
    (Array_Tuple_i32_i32){.data = __d__, .length = __s__.size, .capacity = __s__.size}; \
})

#define tsc_set_entries_string(_s_) ({ \
    TscSet_string __s__ = (_s_); \
    Tuple_string_string *__d__ = (Tuple_string_string*)_tsc_arr_data_alloc(__s__.size * sizeof(Tuple_string_string)); \
    for (size_t __i__ = 0; __i__ < __s__.size; __i__++) { __d__[__i__]._0 = __s__._vals[__i__]; __d__[__i__]._1 = __s__._vals[__i__]; tsc_string_retain(__d__[__i__]._0); tsc_string_retain(__d__[__i__]._1); } \
    (Array_Tuple_string_string){.data = __d__, .length = __s__.size, .capacity = __s__.size}; \
})

#define tsc_set_union_i32(_a_, _b_) ({ \
    TscSet_i32 __a__ = (_a_), __b__ = (_b_); \
    TscSet_i32 __r__ = tsc_set_create_i32(); \
    for (size_t __i__ = 0; __i__ < __a__.size; __i__++) tsc_set_add_i32(&__r__, __a__._vals[__i__]); \
    for (size_t __i__ = 0; __i__ < __b__.size; __i__++) tsc_set_add_i32(&__r__, __b__._vals[__i__]); \
    __r__; \
})

#define tsc_set_union_string(_a_, _b_) ({ \
    TscSet_string __a__ = (_a_), __b__ = (_b_); \
    TscSet_string __r__ = tsc_set_create_string(); \
    for (size_t __i__ = 0; __i__ < __a__.size; __i__++) tsc_set_add_string(&__r__, __a__._vals[__i__]); \
    for (size_t __i__ = 0; __i__ < __b__.size; __i__++) tsc_set_add_string(&__r__, __b__._vals[__i__]); \
    __r__; \
})

#define tsc_set_intersection_i32(_a_, _b_) ({ \
    TscSet_i32 __a__ = (_a_), __b__ = (_b_); \
    TscSet_i32 __r__ = tsc_set_create_i32(); \
    for (size_t __i__ = 0; __i__ < __a__.size; __i__++) \
        if (tsc_set_has_i32(&__b__, __a__._vals[__i__])) tsc_set_add_i32(&__r__, __a__._vals[__i__]); \
    __r__; \
})

#define tsc_set_intersection_string(_a_, _b_) ({ \
    TscSet_string __a__ = (_a_), __b__ = (_b_); \
    TscSet_string __r__ = tsc_set_create_string(); \
    for (size_t __i__ = 0; __i__ < __a__.size; __i__++) \
        if (tsc_set_has_string(&__b__, __a__._vals[__i__])) tsc_set_add_string(&__r__, __a__._vals[__i__]); \
    __r__; \
})

#define tsc_set_difference_i32(_a_, _b_) ({ \
    TscSet_i32 __a__ = (_a_), __b__ = (_b_); \
    TscSet_i32 __r__ = tsc_set_create_i32(); \
    for (size_t __i__ = 0; __i__ < __a__.size; __i__++) \
        if (!tsc_set_has_i32(&__b__, __a__._vals[__i__])) tsc_set_add_i32(&__r__, __a__._vals[__i__]); \
    __r__; \
})

#define tsc_set_difference_string(_a_, _b_) ({ \
    TscSet_string __a__ = (_a_), __b__ = (_b_); \
    TscSet_string __r__ = tsc_set_create_string(); \
    for (size_t __i__ = 0; __i__ < __a__.size; __i__++) \
        if (!tsc_set_has_string(&__b__, __a__._vals[__i__])) tsc_set_add_string(&__r__, __a__._vals[__i__]); \
    __r__; \
})

#define tsc_set_symmetric_difference_i32(_a_, _b_) ({ \
    TscSet_i32 __a__ = (_a_), __b__ = (_b_); \
    TscSet_i32 __r__ = tsc_set_create_i32(); \
    for (size_t __i__ = 0; __i__ < __a__.size; __i__++) \
        if (!tsc_set_has_i32(&__b__, __a__._vals[__i__])) tsc_set_add_i32(&__r__, __a__._vals[__i__]); \
    for (size_t __i__ = 0; __i__ < __b__.size; __i__++) \
        if (!tsc_set_has_i32(&__a__, __b__._vals[__i__])) tsc_set_add_i32(&__r__, __b__._vals[__i__]); \
    __r__; \
})

#define tsc_set_symmetric_difference_string(_a_, _b_) ({ \
    TscSet_string __a__ = (_a_), __b__ = (_b_); \
    TscSet_string __r__ = tsc_set_create_string(); \
    for (size_t __i__ = 0; __i__ < __a__.size; __i__++) \
        if (!tsc_set_has_string(&__b__, __a__._vals[__i__])) tsc_set_add_string(&__r__, __a__._vals[__i__]); \
    for (size_t __i__ = 0; __i__ < __b__.size; __i__++) \
        if (!tsc_set_has_string(&__a__, __b__._vals[__i__])) tsc_set_add_string(&__r__, __b__._vals[__i__]); \
    __r__; \
})

#define tsc_set_is_subset_of_i32(_a_, _b_) ({ \
    TscSet_i32 __a__ = (_a_), __b__ = (_b_); bool __r__ = true; \
    for (size_t __i__ = 0; __i__ < __a__.size && __r__; __i__++) \
        if (!tsc_set_has_i32(&__b__, __a__._vals[__i__])) __r__ = false; \
    __r__; \
})

#define tsc_set_is_subset_of_string(_a_, _b_) ({ \
    TscSet_string __a__ = (_a_), __b__ = (_b_); bool __r__ = true; \
    for (size_t __i__ = 0; __i__ < __a__.size && __r__; __i__++) \
        if (!tsc_set_has_string(&__b__, __a__._vals[__i__])) __r__ = false; \
    __r__; \
})

#define tsc_set_is_superset_of_i32(_a_, _b_) ({ \
    TscSet_i32 __a__ = (_a_), __b__ = (_b_); bool __r__ = true; \
    for (size_t __i__ = 0; __i__ < __b__.size && __r__; __i__++) \
        if (!tsc_set_has_i32(&__a__, __b__._vals[__i__])) __r__ = false; \
    __r__; \
})

#define tsc_set_is_superset_of_string(_a_, _b_) ({ \
    TscSet_string __a__ = (_a_), __b__ = (_b_); bool __r__ = true; \
    for (size_t __i__ = 0; __i__ < __b__.size && __r__; __i__++) \
        if (!tsc_set_has_string(&__a__, __b__._vals[__i__])) __r__ = false; \
    __r__; \
})

#define tsc_set_is_disjoint_from_i32(_a_, _b_) ({ \
    TscSet_i32 __a__ = (_a_), __b__ = (_b_); bool __r__ = true; \
    for (size_t __i__ = 0; __i__ < __a__.size && __r__; __i__++) \
        if (tsc_set_has_i32(&__b__, __a__._vals[__i__])) __r__ = false; \
    __r__; \
})

#define tsc_set_is_disjoint_from_string(_a_, _b_) ({ \
    TscSet_string __a__ = (_a_), __b__ = (_b_); bool __r__ = true; \
    for (size_t __i__ = 0; __i__ < __a__.size && __r__; __i__++) \
        if (tsc_set_has_string(&__b__, __a__._vals[__i__])) __r__ = false; \
    __r__; \
})

/* tsc_throw/tsc_panic moved below the tsc_err_* family (#326): panic text
 * goes to the bound err Writer (byte-identical, printf-free). _Noreturn
 * guard for cc65 (TSC_NES) travels with them. */

/* tsc_capture_stack — capture call stack as string (stub for desktop) */
static inline String tsc_capture_stack(void) {
    static const char _tsc_stack_stub[] = "(stack trace not available)";
    return _tsc_str_make(_tsc_stack_stub, sizeof(_tsc_stack_stub) - 1, 0);
}

/* Numeric-to-string conversions (used by optional chaining x?.toString()) */
static inline String tsc_bool_to_string(bool v) {
    return v ? STR_LIT("true") : STR_LIT("false");
}
static inline String tsc_i32_to_string(int32_t v) {
#ifdef TSC_EMBEDDED
    char tmp[12];
    int n = sprintf(tmp, "%d", v);
    return _tsc_str_make(tmp, (size_t)n, (size_t)n + 1);
#else
    char *buf = (char *)_tsc_xmalloc(32);
    int n = snprintf(buf, 32, "%d", v);
    return _tsc_str_make(buf, (size_t)(n > 0 ? n : 0), 32);
#endif
}
static inline String tsc_i64_to_string(int64_t v) {
#ifdef __AVR__
    char tmp[24];
    uint64_t uv;
    int neg = 0;
    if (v < 0) { neg = 1; uv = (uint64_t)(-(v + 1)) + 1; } else { uv = (uint64_t)v; }
    char *p = tmp + 23;
    *p = '\0';
    int len = 0;
    if (uv == 0) { *--p = '0'; len = 1; }
    else { while (uv > 0) { *--p = '0' + (char)(uv % 10); uv /= 10; len++; } }
    if (neg) { *--p = '-'; len++; }
    return _tsc_str_make(p, (size_t)len, (size_t)len + 1);
#elif defined(TSC_EMBEDDED)
    char tmp[24];
    int n = sprintf(tmp, "%lld", (long long)v);
    return _tsc_str_make(tmp, (size_t)n, (size_t)n + 1);
#else
    char *buf = (char *)_tsc_xmalloc(32);
    int n = snprintf(buf, 32, "%lld", (long long)v);
    return _tsc_str_make(buf, (size_t)(n > 0 ? n : 0), 32);
#endif
}
static inline String tsc_u64_to_string(uint64_t v) {
#ifdef __AVR__
    char tmp[24];
    char *p = tmp + 23;
    *p = '\0';
    int len = 0;
    if (v == 0) { *--p = '0'; len = 1; }
    else { while (v > 0) { *--p = '0' + (char)(v % 10); v /= 10; len++; } }
    return _tsc_str_make(p, (size_t)len, (size_t)len + 1);
#elif defined(TSC_EMBEDDED)
    char tmp[24];
    int n = sprintf(tmp, "%llu", (unsigned long long)v);
    return _tsc_str_make(tmp, (size_t)n, (size_t)n + 1);
#else
    char *buf = (char *)_tsc_xmalloc(32);
    int n = snprintf(buf, 32, "%llu", (unsigned long long)v);
    return _tsc_str_make(buf, (size_t)(n > 0 ? n : 0), 32);
#endif
}
/* JS-compatible double formatting (P2 - TS compat).
 * NaN -> "NaN", Infinity -> "Infinity", -Infinity -> "-Infinity".
 * Integers without decimal: 1.0 -> "1".
 * Shortest round-trip via incremental precision.
 * Exponent without padding: 1e-7 (not 1e-07). */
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
    for (int prec = 1; prec <= 17; prec++) {
        n = snprintf(buf, sz, "%.*g", prec, v);
        double parsed = strtod(buf, NULL);
        if (parsed == v) break;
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

static inline String tsc_f64_to_string(double v) {
#ifdef TSC_EMBEDDED
    char tmp[32];
    int n = tsc_format_double(tmp, 32, v);
    return _tsc_str_make(tmp, (size_t)n, (size_t)n + 1);
#else
    char *buf = (char *)_tsc_xmalloc(64);
    int n = tsc_format_double(buf, 64, v);
    return _tsc_str_make(buf, (size_t)(n > 0 ? n : 0), 64);
#endif
}

/* Returns pointer to static buffer with JS-formatted double.
 * Uses 8 rotating buffers so multiple calls in one printf work correctly. */
static inline const char *tsc_dtoa(double v) {
    static char _bufs[8][32];
    static int _idx = 0;
    char *buf = _bufs[_idx & 7];
    _idx++;
    /* JS console prints negative zero as "-0" (Node inspect); String(-0)
     * stays "0", so this lives here, not in tsc_format_double */
    if (v == 0 && signbit(v)) { memcpy(buf, "-0", 3); return buf; }
    tsc_format_double(buf, 32, v);
    return buf;
}

/* Decimal fixed-point formatting.
 * Formats a scaled integer as a decimal string with fixed decimal places.
 * Example: tsc_dec_dtoa(15000, 10000, 4) -> "1.5000"
 * Uses 8 rotating static buffers (same pattern as tsc_dtoa). */
static inline const char *tsc_dec_dtoa(int64_t v, int32_t scale, int decimals) {
    static char _bufs[8][32];
    static int _idx = 0;
    char *buf = _bufs[_idx & 7];
    _idx++;
    int neg = v < 0;
    uint64_t av = neg ? (uint64_t)(-(v + 1)) + 1 : (uint64_t)v;
    uint64_t ipart = av / (uint64_t)scale;
    uint64_t fpart = av % (uint64_t)scale;
#if defined(__AVR__) || (defined(TSC_EMBEDDED) && !defined(__INT64_TYPE__))
    snprintf(buf, 32, "%s%lu.%0*lu", neg ? "-" : "",
             (unsigned long)ipart, decimals, (unsigned long)fpart);
#else
    snprintf(buf, 32, "%s%llu.%0*llu", neg ? "-" : "",
             (unsigned long long)ipart, decimals, (unsigned long long)fpart);
#endif
    return buf;
}

static inline String tsc_d8_to_string(d8_t v) {
    const char *s = tsc_dec_dtoa((int64_t)v, 100, 2);
    size_t n = strlen(s);
#ifdef TSC_EMBEDDED
    char tmp[16]; memcpy(tmp, s, n + 1); return _tsc_str_make(tmp, n, n + 1);
#else
    char *buf = (char *)_tsc_xmalloc(n + 1); memcpy(buf, s, n + 1);
    return _tsc_str_make(buf, n, n + 1);
#endif
}
static inline String tsc_d16_to_string(d16_t v) {
    const char *s = tsc_dec_dtoa((int64_t)v, 100, 2);
    size_t n = strlen(s);
#ifdef TSC_EMBEDDED
    char tmp[16]; memcpy(tmp, s, n + 1); return _tsc_str_make(tmp, n, n + 1);
#else
    char *buf = (char *)_tsc_xmalloc(n + 1); memcpy(buf, s, n + 1);
    return _tsc_str_make(buf, n, n + 1);
#endif
}
static inline String tsc_d32_to_string(d32_t v) {
    const char *s = tsc_dec_dtoa((int64_t)v, 10000, 4);
    size_t n = strlen(s);
#ifdef TSC_EMBEDDED
    char tmp[16]; memcpy(tmp, s, n + 1); return _tsc_str_make(tmp, n, n + 1);
#else
    char *buf = (char *)_tsc_xmalloc(n + 1); memcpy(buf, s, n + 1);
    return _tsc_str_make(buf, n, n + 1);
#endif
}
static inline String tsc_d64_to_string(d64_t v) {
    const char *s = tsc_dec_dtoa((int64_t)v, 100000000, 8);
    size_t n = strlen(s);
#ifdef TSC_EMBEDDED
    char tmp[32]; memcpy(tmp, s, n + 1); return _tsc_str_make(tmp, n, n + 1);
#else
    char *buf = (char *)_tsc_xmalloc(n + 1); memcpy(buf, s, n + 1);
    return _tsc_str_make(buf, n, n + 1);
#endif
}

/* string.lastIndexOf(sub): returns last position of sub, or -1 */
static inline ptrdiff_t tsc_string_last_index_of(String s, String sub) {
    return _tsc_str_rfind(&s, &sub);
}

/* -------------------------------------------------------------------------
 * String heap allocation / concat / format
 * ------------------------------------------------------------------------- */

/* Free a heap-allocated string (no-op if capacity==0, i.e. string literal) */
static inline void tsc_string_free(String s) {
    tsc_string_release(s);
}

/* String equality */
static inline bool tsc_string_eq(String a, String b) {
    return _tsc_str_eq(a, b);
}

/* Concatenate two strings → new heap String */
static inline String tsc_string_concat(String a, String b) {
    size_t len = a.length + b.length;
    char *buf = _tsc_str_malloc(len + 1);
    _tsc_str_copy_to(buf, &a, 0, a.length);
    _tsc_str_copy_to(buf + a.length, &b, 0, b.length);
    buf[len] = '\0';
    return _tsc_str_make(buf, len, len + 1);
}

/* Concatenate N strings → single heap allocation (avoids intermediate leaks) */
static inline String tsc_string_concat_n(const String *parts, size_t n) {
    size_t total = 0;
    for (size_t i = 0; i < n; i++) total += parts[i].length;
    char *buf = _tsc_str_malloc(total + 1);
    size_t pos = 0;
    for (size_t i = 0; i < n; i++) {
        _tsc_str_copy_to(buf + pos, &parts[i], 0, parts[i].length);
        pos += parts[i].length;
    }
    buf[total] = '\0';
    return _tsc_str_make(buf, total, total + 1);
}

/* Format string → new heap String (like sprintf) */
#ifdef __AVR__
static size_t _tsc_format_impl(char *buf, const char *fmt, va_list ap) {
    size_t len = 0;
    char tmp[32];
    const char *p = fmt;
    while (*p) {
        if (*p != '%') { if (buf) *buf++ = *p; len++; p++; continue; }
        p++;
        if (*p == '%') { if (buf) *buf++ = '%'; len++; p++; continue; }
        if (*p == 'l' && *(p+1) == 'l' && *(p+2) == 'd') {
            long long v = va_arg(ap, long long);
            uint64_t uv; int neg = 0;
            if (v < 0) { neg = 1; uv = (uint64_t)(-(v + 1)) + 1; } else { uv = (uint64_t)v; }
            char *q = tmp + 31; *q = '\0'; int dlen = 0;
            if (uv == 0) { *--q = '0'; dlen = 1; }
            else { while (uv > 0) { *--q = '0' + (char)(uv % 10); uv /= 10; dlen++; } }
            if (neg) { *--q = '-'; dlen++; }
            if (buf) { memcpy(buf, q, (size_t)dlen); buf += dlen; }
            len += (size_t)dlen; p += 3;
        } else if (*p == 'l' && *(p+1) == 'l' && *(p+2) == 'u') {
            unsigned long long v = va_arg(ap, unsigned long long);
            char *q = tmp + 31; *q = '\0'; int dlen = 0;
            if (v == 0) { *--q = '0'; dlen = 1; }
            else { while (v > 0) { *--q = '0' + (char)(v % 10); v /= 10; dlen++; } }
            if (buf) { memcpy(buf, q, (size_t)dlen); buf += dlen; }
            len += (size_t)dlen; p += 3;
        } else if (*p == 'z' && *(p+1) == 'u') {
            int n = sprintf(tmp, "%u", (unsigned)va_arg(ap, size_t));
            if (buf) { memcpy(buf, tmp, (size_t)n); buf += n; }
            len += (size_t)n; p += 2;
        } else if (*p == 'l' && *(p+1) == 'd') {
            int n = sprintf(tmp, "%ld", va_arg(ap, long));
            if (buf) { memcpy(buf, tmp, (size_t)n); buf += n; }
            len += (size_t)n; p += 2;
        } else if (*p == 'l' && *(p+1) == 'u') {
            int n = sprintf(tmp, "%lu", va_arg(ap, unsigned long));
            if (buf) { memcpy(buf, tmp, (size_t)n); buf += n; }
            len += (size_t)n; p += 2;
        } else if (*p == 'd') {
            int n = sprintf(tmp, "%d", va_arg(ap, int));
            if (buf) { memcpy(buf, tmp, (size_t)n); buf += n; }
            len += (size_t)n; p++;
        } else if (*p == 'u') {
            int n = sprintf(tmp, "%u", va_arg(ap, unsigned));
            if (buf) { memcpy(buf, tmp, (size_t)n); buf += n; }
            len += (size_t)n; p++;
        } else if (*p == 'g') {
            int n = tsc_format_double(tmp, sizeof(tmp), va_arg(ap, double));
            if (buf) { memcpy(buf, tmp, (size_t)n); buf += n; }
            len += (size_t)n; p++;
        } else if (*p == 's') {
            const char *s = va_arg(ap, const char *);
            size_t slen = strlen(s);
            if (buf) { memcpy(buf, s, slen); buf += slen; }
            len += slen; p++;
        } else if (*p == 'c') {
            if (buf) *buf++ = (char)va_arg(ap, int); else va_arg(ap, int);
            len++; p++;
        } else if (*p == '.' && *(p+1) == '*' && *(p+2) == 's') {
            int slen = va_arg(ap, int);
            const char *s = va_arg(ap, const char *);
            if (buf) { memcpy(buf, s, (size_t)slen); buf += slen; }
            len += (size_t)slen; p += 3;
        } else {
            if (buf) *buf++ = '%'; len++;
        }
    }
    if (buf) *buf = '\0';
    return len;
}
static inline String tsc_string_format(const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    size_t len = _tsc_format_impl(NULL, fmt, ap);
    va_end(ap);
    char *buf = _tsc_str_alloc(len + 1);
    va_start(ap, fmt);
    _tsc_format_impl(buf, fmt, ap);
    va_end(ap);
    return _tsc_str_make(buf, len, len + 1);
}
#elif defined(TSC_NES)
static inline String tsc_string_format(const char *fmt, ...) {
    static char _fmt_buf[128];
    va_list a;
    va_start(a, fmt);
    vsprintf(_fmt_buf, fmt, a);
    va_end(a);
    size_t sz = strlen(_fmt_buf);
    return _tsc_str_make(_fmt_buf, sz, sz + 1);
}
#else
static inline String tsc_string_format(const char *fmt, ...) {
    va_list a, b;
    va_start(a, fmt);
    va_copy(b, a);
    int n = vsnprintf(NULL, 0, fmt, a);
    va_end(a);
    size_t sz = (n > 0) ? (size_t)n : 0;
    char *buf = _tsc_str_malloc(sz + 1);
    vsnprintf(buf, sz + 1, fmt, b);
    va_end(b);
    return _tsc_str_make(buf, sz, sz + 1);
}
#endif

/* -------------------------------------------------------------------------
 * String query methods (return primitive types — no heap issue)
 * ------------------------------------------------------------------------- */

static inline bool tsc_string_includes(String s, String sub) {
    if (sub.length == 0) return true;
    if (sub.length > s.length) return false;
    return _tsc_str_find(&s, &sub, 0) >= 0;
}

static inline bool tsc_string_starts_with(String s, String prefix) {
    if (prefix.length > s.length) return false;
    for (size_t i = 0; i < prefix.length; i++)
        if (_tsc_str_get(&s, i) != _tsc_str_get(&prefix, i)) return false;
    return true;
}

static inline bool tsc_string_ends_with(String s, String suffix) {
    if (suffix.length > s.length) return false;
    for (size_t i = 0; i < suffix.length; i++)
        if (_tsc_str_get(&s, s.length - suffix.length + i) != _tsc_str_get(&suffix, i)) return false;
    return true;
}

static inline ptrdiff_t tsc_string_index_of(String s, String sub) {
    if (sub.length == 0) return 0;
    return _tsc_str_find(&s, &sub, 0);
}

/* -------------------------------------------------------------------------
 * String transform methods (return new heap String)
 * ------------------------------------------------------------------------- */

static inline String tsc_string_slice(String s, int32_t start, int32_t end_idx) {
    int32_t len = (int32_t)s.length;
    if (start < 0) start = len + start;
    if (start < 0) start = 0;
    if (end_idx < 0) end_idx = len + end_idx;
    if (end_idx > len) end_idx = len;
    if (start >= end_idx) { char *e = _tsc_str_malloc(1); e[0] = '\0'; return _tsc_str_make(e, 0, 1); }
    size_t n = (size_t)(end_idx - start);
    char *buf = _tsc_str_malloc(n + 1);
    _tsc_str_copy_to(buf, &s, (size_t)start, n); buf[n] = '\0';
    return _tsc_str_make(buf, n, n + 1);
}

static inline String tsc_string_substring(String s, int32_t start, int32_t end_idx) {
    int32_t len = (int32_t)s.length;
    if (start < 0) start = 0;
    if (end_idx < 0) end_idx = 0;
    if (start > len) start = len;
    if (end_idx > len) end_idx = len;
    if (start > end_idx) { int32_t t = start; start = end_idx; end_idx = t; }
    return tsc_string_slice(s, start, end_idx);
}

static inline String tsc_string_to_lower(String s) {
    char *buf = _tsc_str_malloc(s.length + 1);
    for (size_t i = 0; i < s.length; i++) buf[i] = (char)tolower((unsigned char)_tsc_str_get(&s, i));
    buf[s.length] = '\0';
    return _tsc_str_make(buf, s.length, s.length + 1);
}

static inline String tsc_string_to_upper(String s) {
    char *buf = _tsc_str_malloc(s.length + 1);
    for (size_t i = 0; i < s.length; i++) buf[i] = (char)toupper((unsigned char)_tsc_str_get(&s, i));
    buf[s.length] = '\0';
    return _tsc_str_make(buf, s.length, s.length + 1);
}

static inline String tsc_string_trim(String s) {
    size_t i = 0, j = s.length;
    while (i < j && isspace((unsigned char)_tsc_str_get(&s, i))) i++;
    while (j > i && isspace((unsigned char)_tsc_str_get(&s, j-1))) j--;
    size_t n = j - i;
    char *buf = _tsc_str_malloc(n + 1);
    _tsc_str_copy_to(buf, &s, i, n); buf[n] = '\0';
    return _tsc_str_make(buf, n, n + 1);
}

static inline String tsc_string_trim_start(String s) {
    size_t i = 0;
    while (i < s.length && isspace((unsigned char)_tsc_str_get(&s, i))) i++;
    size_t n = s.length - i;
    char *buf = _tsc_str_malloc(n + 1);
    _tsc_str_copy_to(buf, &s, i, n); buf[n] = '\0';
    return _tsc_str_make(buf, n, n + 1);
}

static inline String tsc_string_trim_end(String s) {
    size_t j = s.length;
    while (j > 0 && isspace((unsigned char)_tsc_str_get(&s, j-1))) j--;
    char *buf = _tsc_str_malloc(j + 1);
    _tsc_str_copy_to(buf, &s, 0, j); buf[j] = '\0';
    return _tsc_str_make(buf, j, j + 1);
}

static inline String tsc_string_pad_start(String s, int32_t target_len, String fill) {
    if ((int32_t)s.length >= target_len) {
        char *b = _tsc_str_malloc(s.length + 1); _tsc_str_copy_to(b, &s, 0, s.length); b[s.length] = '\0';
        return _tsc_str_make(b, s.length, s.length + 1);
    }
    size_t pad = (size_t)(target_len - (int32_t)s.length);
    size_t total = (size_t)target_len;
    char *buf = _tsc_str_malloc(total + 1);
    for (size_t i = 0; i < pad; i++) buf[i] = fill.length > 0 ? _tsc_str_get(&fill, i % fill.length) : ' ';
    _tsc_str_copy_to(buf + pad, &s, 0, s.length); buf[total] = '\0';
    return _tsc_str_make(buf, total, total + 1);
}

static inline String tsc_string_pad_end(String s, int32_t target_len, String fill) {
    if ((int32_t)s.length >= target_len) {
        char *b = _tsc_str_malloc(s.length + 1); _tsc_str_copy_to(b, &s, 0, s.length); b[s.length] = '\0';
        return _tsc_str_make(b, s.length, s.length + 1);
    }
    size_t total = (size_t)target_len;
    char *buf = _tsc_str_malloc(total + 1);
    _tsc_str_copy_to(buf, &s, 0, s.length);
    for (size_t i = s.length; i < total; i++) buf[i] = fill.length > 0 ? _tsc_str_get(&fill, (i - s.length) % fill.length) : ' ';
    buf[total] = '\0';
    return _tsc_str_make(buf, total, total + 1);
}

static inline String tsc_string_replace(String s, String from, String to) {
    ptrdiff_t pos = tsc_string_index_of(s, from);
    if (pos < 0 || from.length == 0) {
        char *b = _tsc_str_malloc(s.length + 1); _tsc_str_copy_to(b, &s, 0, s.length); b[s.length] = '\0';
        return _tsc_str_make(b, s.length, s.length + 1);
    }
    size_t n = s.length - from.length + to.length;
    char *buf = _tsc_str_malloc(n + 1);
    _tsc_str_copy_to(buf, &s, 0, (size_t)pos);
    _tsc_str_copy_to(buf + pos, &to, 0, to.length);
    size_t after = (size_t)pos + from.length;
    _tsc_str_copy_to(buf + pos + to.length, &s, after, s.length - after);
    buf[n] = '\0';
    return _tsc_str_make(buf, n, n + 1);
}

static inline String tsc_string_replace_all(String s, String from, String to) {
    if (from.length == 0) {
        char *b = _tsc_str_malloc(s.length + 1); _tsc_str_copy_to(b, &s, 0, s.length); b[s.length] = '\0';
        return _tsc_str_make(b, s.length, s.length + 1);
    }
    size_t count = 0;
    for (size_t i = 0; i + from.length <= s.length; ) {
        bool match = true;
        for (size_t j = 0; j < from.length; j++) {
            if (_tsc_str_get(&s, i + j) != _tsc_str_get(&from, j)) { match = false; break; }
        }
        if (match) { count++; i += from.length; } else i++;
    }
    size_t n = s.length + count * (to.length - from.length);
    char *buf = _tsc_str_malloc(n + 1);
    size_t dst = 0;
    for (size_t i = 0; i < s.length; ) {
        bool match = (i + from.length <= s.length);
        if (match) { for (size_t j = 0; j < from.length; j++) { if (_tsc_str_get(&s, i + j) != _tsc_str_get(&from, j)) { match = false; break; } } }
        if (match) {
            _tsc_str_copy_to(buf + dst, &to, 0, to.length); dst += to.length; i += from.length;
        } else { buf[dst++] = _tsc_str_get(&s, i++); }
    }
    buf[n] = '\0';
    return _tsc_str_make(buf, n, n + 1);
}

static inline String tsc_string_char_at(String s, int32_t idx) {
    if (idx < 0 || (size_t)idx >= s.length) { char *b = _tsc_str_malloc(1); b[0] = '\0'; return _tsc_str_make(b, 0, 1); }
    char *buf = _tsc_str_malloc(2);
    buf[0] = _tsc_str_get(&s, (size_t)idx); buf[1] = '\0';
    return _tsc_str_make(buf, 1, 2);
}

static inline String tsc_string_from_char_code(int32_t code) {
    char *buf = _tsc_str_malloc(2);
    buf[0] = (char)(code & 0xFF);
    buf[1] = '\0';
    return _tsc_str_make(buf, 1, 2);
}

static inline String tsc_string_repeat(String s, int32_t n) {
    if (n <= 0 || s.length == 0) { char *b = _tsc_str_malloc(1); b[0] = '\0'; return _tsc_str_make(b, 0, 1); }
    size_t total = s.length * (size_t)n;
    char *buf = _tsc_str_malloc(total + 1);
    for (int32_t i = 0; i < n; i++) _tsc_str_copy_to(buf + (size_t)i * s.length, &s, 0, s.length);
    buf[total] = '\0';
    return _tsc_str_make(buf, total, total + 1);
}

/* tsc_string_split: split s by sep, write pointers to *out_parts, count to *out_len */
static inline void tsc_string_split(String s, String sep, String **out_parts, int32_t *out_len) {
    int32_t cnt = 1;
    if (sep.length > 0) {
        for (size_t i = 0; i + sep.length <= s.length; ) {
            bool match = true;
            for (size_t j = 0; j < sep.length; j++) {
                if (_tsc_str_get(&s, i + j) != _tsc_str_get(&sep, j)) { match = false; break; }
            }
            if (match) { cnt++; i += sep.length; } else i++;
        }
    }
    String *parts = (String *)_tsc_str_malloc((size_t)cnt * sizeof(String));
    int32_t pi = 0; size_t start = 0;
    if (sep.length == 0) { parts[0] = s; *out_parts = parts; *out_len = 1; return; }
    for (size_t i = 0; i <= s.length; ) {
        bool at_sep = (i == s.length);
        if (!at_sep) {
            at_sep = true;
            for (size_t j = 0; j < sep.length; j++) {
                if (_tsc_str_get(&s, i + j) != _tsc_str_get(&sep, j)) { at_sep = false; break; }
            }
        }
        if (at_sep) {
            size_t n = i - start;
            char *buf = _tsc_str_malloc(n + 1); _tsc_str_copy_to(buf, &s, start, n); buf[n] = '\0';
            parts[pi++] = _tsc_str_make(buf, n, n + 1);
            start = i + sep.length;
            if (i == s.length) break;
            i += sep.length;
        } else i++;
    }
    *out_parts = parts; *out_len = cnt;
}

/* Free array of strings from tsc_string_split */
static inline void tsc_string_array_free(String *parts, int32_t len) {
    for (int32_t i = 0; i < len; i++) tsc_string_free(parts[i]);
    free(parts);
}

/* tsc_string_split_expr: returns Array_string for expression-context split (e.g. s.split(" ").length) */
#define tsc_string_split_expr(s, sep) ({ \
    String *_sp_; int32_t _sl_; \
    tsc_string_split(s, sep, &_sp_, &_sl_); \
    (Array_string){ .data = _sp_, .length = (size_t)_sl_, .capacity = (size_t)_sl_ }; \
})

/* JSON stringify: wraps a String value in double-quotes with basic escaping */
static inline String tsc_json_stringify_string(String s) {
    size_t cap = s.length * 2 + 3;
    char *buf = _tsc_str_malloc(cap);
    size_t pos = 0;
    buf[pos++] = '"';
    for (size_t i = 0; i < (size_t)s.length; i++) {
        unsigned char c = (unsigned char)_tsc_str_get(&s, i);
        if      (c == '"')  { buf[pos++] = '\\'; buf[pos++] = '"'; }
        else if (c == '\\') { buf[pos++] = '\\'; buf[pos++] = '\\'; }
        else if (c == '\n') { buf[pos++] = '\\'; buf[pos++] = 'n'; }
        else if (c == '\r') { buf[pos++] = '\\'; buf[pos++] = 'r'; }
        else if (c == '\t') { buf[pos++] = '\\'; buf[pos++] = 't'; }
        else                { buf[pos++] = (char)c; }
    }
    buf[pos++] = '"';
    buf[pos] = '\0';
    return _tsc_str_make(buf, (int32_t)pos, (int32_t)cap);
}

/* -------------------------------------------------------------------------
 * Parse functions
 * Non-opt versions are regular static inline functions.
 * Opt-returning versions are GCC statement-expression macros because
 * opt_T types are typedef'd AFTER #include "runtime.h" in generated files.
 *
 * All parse functions support 0x (hex), 0b (binary), 0o (octal) prefixes
 * in addition to plain decimal / float notation.
 * ------------------------------------------------------------------------- */

/* Helper: parse integer from null-terminated string with 0x/0b/0o prefix support.
 * Returns 1 on success, 0 on failure. Result written to *out.
 * Uses strtol on targets without strtoll (TSC_NO_STRTOLL),
 * strtoll everywhere else. */
#ifdef TSC_NO_STRTOLL
typedef long _tsc_strtol_t;
#define _tsc_strtol strtol
#else
typedef long long _tsc_strtol_t;
#define _tsc_strtol strtoll
#endif

static inline int _tsc_parse_prefixed_i64(const char *b, int64_t *out) {
    if (b[0] == '0' && (b[1] == 'x' || b[1] == 'X')) {
        char *e; _tsc_strtol_t v = _tsc_strtol(b, &e, 16);
        if (e == b || *e != '\0') return 0;
        *out = (int64_t)v; return 1;
    }
    if (b[0] == '0' && (b[1] == 'b' || b[1] == 'B')) {
        if (b[2] == '\0') return 0;
        const char *s = b + 2; char *e; _tsc_strtol_t v = _tsc_strtol(s, &e, 2);
        if (e == s || *e != '\0') return 0;
        *out = (int64_t)v; return 1;
    }
    if (b[0] == '0' && (b[1] == 'o' || b[1] == 'O')) {
        if (b[2] == '\0') return 0;
        const char *s = b + 2; char *e; _tsc_strtol_t v = _tsc_strtol(s, &e, 8);
        if (e == s || *e != '\0') return 0;
        *out = (int64_t)v; return 1;
    }
    /* decimal: allow float-like input (parseInt("3.14") → 3), truncate fraction */
    char *e; double dv = strtod(b, &e);
    if (e == b) return 0;
    *out = (int64_t)dv; return 1;
}

/* Helper: parse double from null-terminated string with 0x/0b/0o prefix support.
 * Returns 1 on success, 0 on failure. Result written to *out. */
static inline int _tsc_parse_prefixed_f64(const char *b, double *out) {
    if (b[0] == '0' && (b[1] == 'x' || b[1] == 'X')) {
        char *e; _tsc_strtol_t v = _tsc_strtol(b, &e, 16);
        if (e == b || *e != '\0') return 0;
        *out = (double)v; return 1;
    }
    if (b[0] == '0' && (b[1] == 'b' || b[1] == 'B')) {
        if (b[2] == '\0') return 0;
        const char *s = b + 2; char *e; _tsc_strtol_t v = _tsc_strtol(s, &e, 2);
        if (e == s || *e != '\0') return 0;
        *out = (double)v; return 1;
    }
    if (b[0] == '0' && (b[1] == 'o' || b[1] == 'O')) {
        if (b[2] == '\0') return 0;
        const char *s = b + 2; char *e; _tsc_strtol_t v = _tsc_strtol(s, &e, 8);
        if (e == s || *e != '\0') return 0;
        *out = (double)v; return 1;
    }
    char *e; double v = strtod(b, &e);
    if (e == b) return 0;
    *out = v; return 1;
}

/* JS ToNumber semantics for implicit mixed-type equality coercion (W012).
 * Unlike the parseInt/parseFloat helpers above, this rejects partial parses:
 * trims JS whitespace, "12px" -> NaN, "" -> 0, exact-case "Infinity" with
 * optional sign, 0x/0X hex. Strings longer than 63 chars are never numbers. */
static inline double tsc_string_to_number(String s) {
    char buf[64];
    size_t n = s.length < 63 ? s.length : 63;
    _tsc_str_copy_to(buf, &s, 0, n);
    buf[n] = '\0';
    char *b = buf;
    while (*b == ' ' || *b == '\t' || *b == '\n' || *b == '\r' || *b == '\v' || *b == '\f') b++;
    size_t len = strlen(b);
    while (len > 0 && (b[len-1] == ' ' || b[len-1] == '\t' || b[len-1] == '\n'
                    || b[len-1] == '\r' || b[len-1] == '\v' || b[len-1] == '\f')) len--;
    b[len] = '\0';
    if (len == 0) return 0.0;                    /* "" / whitespace-only -> 0 */
    const char *t = (*b == '+' || *b == '-') ? b + 1 : b;
    size_t tlen = len - (size_t)(t - b);
    if (tlen == 8 && t[0] == 'I' && strncmp(t, "Infinity", 8) == 0)
        return (*b == '-') ? -INFINITY : INFINITY;
    if (t[0] == 'i' || t[0] == 'I' || t[0] == 'n' || t[0] == 'N')
        return NAN;                              /* strtod accepts "inf"/"nan"; JS ToNumber does not */
    if (tlen > 2 && t[0] == '0' && (t[1] == 'x' || t[1] == 'X')) {
        char *he; _tsc_strtol_t v = _tsc_strtol(t, &he, 16);  /* handles sign + 0x prefix */
        if (he == t || *he != '\0') return NAN;
        return (*b == '-') ? -(double)v : (double)v;
    }
    char *de; double v = strtod(b, &de);
    if (de == b || *de != '\0') return NAN;      /* partial parse -> NaN */
    return v;
}

static inline int32_t tsc_i32_parse(String s) {
    char buf[64]; size_t n = s.length < 63 ? s.length : 63;
    _tsc_str_copy_to(buf, &s, 0, n); buf[n] = '\0';
    int64_t v = 0;
    if (!_tsc_parse_prefixed_i64(buf, &v)) {
        fprintf(stderr, "panic[E406]: parse error: '%s' is not a valid integer\n", buf); exit(1);
    }
    return (int32_t)v;
}

static inline double tsc_parse_f64(String s) {
    char buf[64]; size_t n = s.length < 63 ? s.length : 63;
    _tsc_str_copy_to(buf, &s, 0, n); buf[n] = '\0';
    double v = 0;
    if (!_tsc_parse_prefixed_f64(buf, &v)) {
        fprintf(stderr, "panic[E406]: parse error: '%s' is not a valid number\n", buf); exit(1);
    }
    return v;
}

/* opt_T parse: macros so they can reference opt_i32/opt_f64 at call site */
#define tsc_i32_try_parse(s) ({ \
    String _s_ = (s); char _b_[64]; \
    size_t _n_ = _s_.length < 63 ? _s_.length : 63; \
    _tsc_str_copy_to(_b_, &_s_, 0, _n_); _b_[_n_] = '\0'; \
    int64_t _v_ = 0; int _ok_ = _tsc_parse_prefixed_i64(_b_, &_v_); \
    (opt_i32){ .has_value = _ok_, .value = (int32_t)_v_ }; \
})
#define tsc_try_parse_i32(s) tsc_i32_try_parse(s)

#define tsc_parse_int(s) ({ \
    String _s_ = (s); char _b_[64]; \
    size_t _n_ = _s_.length < 63 ? _s_.length : 63; \
    _tsc_str_copy_to(_b_, &_s_, 0, _n_); _b_[_n_] = '\0'; \
    int64_t _v_ = 0; int _ok_ = _tsc_parse_prefixed_i64(_b_, &_v_); \
    (opt_i32){ .has_value = _ok_, .value = (int32_t)_v_ }; \
})

#define tsc_try_parse_f64(s) ({ \
    String _s_ = (s); char _b_[64]; \
    size_t _n_ = _s_.length < 63 ? _s_.length : 63; \
    _tsc_str_copy_to(_b_, &_s_, 0, _n_); _b_[_n_] = '\0'; \
    double _v_ = 0; int _ok_ = _tsc_parse_prefixed_f64(_b_, &_v_); \
    (opt_f64){ .has_value = _ok_, .value = _v_ }; \
})
#define tsc_parse_float(s) tsc_try_parse_f64(s)

/* Decimal parse/tryParse — pure integer, no FPU required */
static inline int _tsc_valid_decimal(const char *s) {
    if (*s == '-' || *s == '+') s++;
    int has_digit = 0;
    while (*s >= '0' && *s <= '9') { has_digit = 1; s++; }
    if (*s == '.') {
        s++;
        while (*s >= '0' && *s <= '9') { has_digit = 1; s++; }
    }
    return has_digit && *s == '\0';
}

static inline int64_t _tsc_parse_decimal_raw(const char *buf, int64_t scale, int decimals) {
    const char *p = buf;
    int neg = 0;
    if (*p == '-') { neg = 1; p++; }
    else if (*p == '+') { p++; }
    int64_t int_part = 0;
    while (*p >= '0' && *p <= '9') {
        int_part = int_part * 10 + (*p - '0');
        p++;
    }
    int64_t result = int_part * scale;
    if (*p == '.') {
        p++;
        int64_t frac_value = 0;
        int frac_count = 0;
        int round_up = 0;
        while (*p >= '0' && *p <= '9') {
            if (frac_count < decimals) {
                frac_value = frac_value * 10 + (*p - '0');
                frac_count++;
            } else if (frac_count == decimals) {
                if (*p >= '5') round_up = 1;
                frac_count++;
            }
            p++;
        }
        while (frac_count < decimals) { frac_value *= 10; frac_count++; }
        result += frac_value;
        if (round_up) result += 1;
    }
    return neg ? -result : result;
}

static inline d8_t tsc_d8_parse(String s) {
    char buf[64]; size_t n = s.length < 63 ? s.length : 63;
    _tsc_str_copy_to(buf, &s, 0, n); buf[n] = '\0';
    if (!_tsc_valid_decimal(buf)) { fprintf(stderr, "panic[E406]: parse error: '%s' is not a valid decimal\n", buf); exit(1); }
    return (d8_t)_tsc_parse_decimal_raw(buf, 100, 2);
}
static inline d16_t tsc_d16_parse(String s) {
    char buf[64]; size_t n = s.length < 63 ? s.length : 63;
    _tsc_str_copy_to(buf, &s, 0, n); buf[n] = '\0';
    if (!_tsc_valid_decimal(buf)) { fprintf(stderr, "panic[E406]: parse error: '%s' is not a valid decimal\n", buf); exit(1); }
    return (d16_t)_tsc_parse_decimal_raw(buf, 100, 2);
}
static inline d32_t tsc_d32_parse(String s) {
    char buf[64]; size_t n = s.length < 63 ? s.length : 63;
    _tsc_str_copy_to(buf, &s, 0, n); buf[n] = '\0';
    if (!_tsc_valid_decimal(buf)) { fprintf(stderr, "panic[E406]: parse error: '%s' is not a valid decimal\n", buf); exit(1); }
    return (d32_t)_tsc_parse_decimal_raw(buf, 10000LL, 4);
}
static inline d64_t tsc_d64_parse(String s) {
    char buf[64]; size_t n = s.length < 63 ? s.length : 63;
    _tsc_str_copy_to(buf, &s, 0, n); buf[n] = '\0';
    if (!_tsc_valid_decimal(buf)) { fprintf(stderr, "panic[E406]: parse error: '%s' is not a valid decimal\n", buf); exit(1); }
    return (d64_t)_tsc_parse_decimal_raw(buf, 100000000LL, 8);
}

#define tsc_d8_try_parse(s) ({ \
    String _s_ = (s); char _b_[64]; \
    size_t _n_ = _s_.length < 63 ? _s_.length : 63; \
    _tsc_str_copy_to(_b_, &_s_, 0, _n_); _b_[_n_] = '\0'; \
    int _ok_ = _tsc_valid_decimal(_b_); \
    d8_t _v_ = _ok_ ? (d8_t)_tsc_parse_decimal_raw(_b_, 100, 2) : 0; \
    (opt_d8){ .has_value = _ok_, .value = _v_ }; \
})
#define tsc_d16_try_parse(s) ({ \
    String _s_ = (s); char _b_[64]; \
    size_t _n_ = _s_.length < 63 ? _s_.length : 63; \
    _tsc_str_copy_to(_b_, &_s_, 0, _n_); _b_[_n_] = '\0'; \
    int _ok_ = _tsc_valid_decimal(_b_); \
    d16_t _v_ = _ok_ ? (d16_t)_tsc_parse_decimal_raw(_b_, 100, 2) : 0; \
    (opt_d16){ .has_value = _ok_, .value = _v_ }; \
})
#define tsc_d32_try_parse(s) ({ \
    String _s_ = (s); char _b_[64]; \
    size_t _n_ = _s_.length < 63 ? _s_.length : 63; \
    _tsc_str_copy_to(_b_, &_s_, 0, _n_); _b_[_n_] = '\0'; \
    int _ok_ = _tsc_valid_decimal(_b_); \
    d32_t _v_ = _ok_ ? (d32_t)_tsc_parse_decimal_raw(_b_, 10000LL, 4) : 0; \
    (opt_d32){ .has_value = _ok_, .value = _v_ }; \
})
#define tsc_d64_try_parse(s) ({ \
    String _s_ = (s); char _b_[64]; \
    size_t _n_ = _s_.length < 63 ? _s_.length : 63; \
    _tsc_str_copy_to(_b_, &_s_, 0, _n_); _b_[_n_] = '\0'; \
    int _ok_ = _tsc_valid_decimal(_b_); \
    d64_t _v_ = _ok_ ? (d64_t)_tsc_parse_decimal_raw(_b_, 100000000LL, 8) : 0; \
    (opt_d64){ .has_value = _ok_, .value = _v_ }; \
})

/* -------------------------------------------------------------------------
 * process.argv support
 * ------------------------------------------------------------------------- */
typedef struct { String  *data; size_t length; size_t capacity; } Array_string;
typedef struct { uint8_t *data; size_t length; size_t capacity; } Array_u8;
#define tsc_array_free_u8(arr) do { \
    Array_u8 *_a_ = (arr); \
    if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); \
    _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; \
} while(0)

typedef struct { bool has_value; String value; } opt_string;

/* process.env.get(key) → opt_string  (key must be null-terminated — string literals are) */
static inline opt_string tsc_env_get(String key) {
    const char *v = getenv(key.data);
    if (!v) return (opt_string){false, _tsc_str_make(NULL, 0, 0)};
    return (opt_string){true, _tsc_str_make((char *)v, strlen(v), 0)};
}
static inline bool tsc_env_has(String key) { return getenv(key.data) != NULL; }

static inline Array_string tsc_make_argv(int argc, char **argv) {
    size_t n = (size_t)(argc > 0 ? argc : 0);
    String *data = (String *)_tsc_xmalloc(n * sizeof(String));
    for (size_t i = 0; i < n; i++) {
        data[i].data = argv[i];
        data[i].length = strlen(argv[i]);
        data[i].capacity = 0;
    }
    return (Array_string){ .data = data, .length = n, .capacity = n };
}

/* -------------------------------------------------------------------------
 * Array functions — GCC statement-expression macros so they can reference
 * Array_T and opt_T types defined AFTER #include "runtime.h".
 * -------------------------------------------------------------------------
 */

/* Default comparator for qsort (ascending) */
static int _tsc_cmp_i32_asc(const void *a, const void *b) {
    int32_t x = *(const int32_t*)a, y = *(const int32_t*)b;
    return (x > y) - (x < y);
}
static int32_t (*_tsc_cmp_i32_user)(int32_t, int32_t) = NULL;
static int _tsc_cmp_i32_user_adapter(const void *a, const void *b) {
    return (int)_tsc_cmp_i32_user(*(const int32_t*)a, *(const int32_t*)b);
}

#define tsc_array_create_i32(cap) ({ \
    size_t _c_ = (size_t)(cap); \
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_c_ * sizeof(int32_t)); \
    (Array_i32){ .data = _d_, .length = 0, .capacity = _c_ }; \
})

#define tsc_array_free_i32(arr) do { \
    Array_i32 *_a_ = (arr); \
    if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); \
    _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; \
} while(0)

#define tsc_array_push_i32(arr, val) do { \
    Array_i32 *_a_ = (arr); int32_t _v_ = (val); \
    if (_a_->length >= _a_->capacity) { \
        size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; \
        _a_->data = (int32_t*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(int32_t)); \
        _a_->capacity = _nc_; \
    } \
    _a_->data[_a_->length++] = _v_; \
} while(0)

#define tsc_array_pop_i32(arr) ({ \
    Array_i32 *_a_ = (arr); \
    opt_i32 _r_ = {false, 0}; \
    if (_a_->length > 0) { _r_ = (opt_i32){true, _a_->data[--_a_->length]}; } \
    _r_; \
})

#define tsc_array_get_checked_i32(arr, idx) ({ \
    Array_i32 _a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0 || (size_t)_i_ >= _a_.length) { \
        fprintf(stderr, "panic[E405]: array index %d out of bounds (length %u)\n", _i_, (unsigned)_a_.length); exit(1); } \
    _a_.data[_i_]; \
})

#define tsc_array_get_checked_string(arr, idx) ({ \
    Array_string _a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0 || (size_t)_i_ >= _a_.length) { \
        fprintf(stderr, "panic[E405]: array index %d out of bounds (length %u)\n", _i_, (unsigned)_a_.length); exit(1); } \
    _a_.data[_i_]; \
})

#define tsc_array_concat_i32(a, b) ({ \
    Array_i32 _a_ = (a), _b_ = (b); \
    size_t _n_ = _a_.length + _b_.length; \
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_n_ * sizeof(int32_t)); \
    memcpy(_d_, _a_.data, _a_.length * sizeof(int32_t)); \
    memcpy(_d_ + _a_.length, _b_.data, _b_.length * sizeof(int32_t)); \
    (Array_i32){ .data = _d_, .length = _n_, .capacity = _n_ }; \
})

#define tsc_array_values_i32(arr) ({ \
    Array_i32 _a_ = (arr); \
    size_t _n_ = _a_.length; \
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_n_ * sizeof(int32_t)); \
    if (_n_) memcpy(_d_, _a_.data, _n_ * sizeof(int32_t)); \
    (Array_i32){ .data = _d_, .length = _n_, .capacity = _n_ }; \
})

#define tsc_array_keys_i32(arr) ({ \
    Array_i32 _a_ = (arr); \
    size_t _n_ = _a_.length; \
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_n_ * sizeof(int32_t)); \
    for (size_t _i_ = 0; _i_ < _n_; _i_++) _d_[_i_] = (int32_t)_i_; \
    (Array_i32){ .data = _d_, .length = _n_, .capacity = _n_ }; \
})

#define tsc_array_slice_i32(arr, start, end_idx) ({ \
    Array_i32 _a_ = (arr); int32_t _s_ = (start), _e_ = (end_idx); \
    if (_s_ < 0) _s_ = 0; if (_e_ > (int32_t)_a_.length) _e_ = (int32_t)_a_.length; \
    size_t _n_ = (_s_ < _e_) ? (size_t)(_e_ - _s_) : 0; \
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_n_ * sizeof(int32_t)); \
    if (_n_) memcpy(_d_, _a_.data + _s_, _n_ * sizeof(int32_t)); \
    (Array_i32){ .data = _d_, .length = _n_, .capacity = _n_ }; \
})

/* #421: fill/reverse/sort are GNU statement expressions (not do/while macros)
 * returning the receiver, so they are usable in expression position —
 * arr.sort().length, const r = arr.reverse(). Statement-position call sites
 * stay valid unchanged. The element typedefs live in the generated program
 * (after this include), so a static inline function cannot see them here. */
#define tsc_array_fill_i32(arr, val, start, end_idx) ({ \
    Array_i32 *_a_ = (arr); int32_t _v_ = (val), _s_ = (start), _e_ = (end_idx); \
    if (_s_ < 0) _s_ = 0; if (_e_ > (int32_t)_a_->length) _e_ = (int32_t)_a_->length; \
    for (int32_t _i_ = _s_; _i_ < _e_; _i_++) _a_->data[_i_] = _v_; \
    *_a_; \
})

#define tsc_array_reverse_i32(arr) ({ \
    Array_i32 *_a_ = (arr); \
    for (size_t _l_ = 0, _r_ = _a_->length; _l_ < _r_; ) { \
        _r_--; int32_t _t_ = _a_->data[_l_]; _a_->data[_l_++] = _a_->data[_r_]; _a_->data[_r_] = _t_; \
    } \
    *_a_; \
})

#define tsc_array_sort_i32(arr, cmp) ({ \
    Array_i32 *_a_ = (arr); \
    if ((cmp) == NULL) { qsort(_a_->data, _a_->length, sizeof(int32_t), _tsc_cmp_i32_asc); } \
    else { _tsc_cmp_i32_user = (cmp); qsort(_a_->data, _a_->length, sizeof(int32_t), _tsc_cmp_i32_user_adapter); } \
    *_a_; \
})

#define tsc_array_includes_i32(arr, val) ({ \
    Array_i32 _a_ = (arr); int32_t _v_ = (val); bool _f_ = false; \
    for (size_t _i_ = 0; _i_ < _a_.length && !_f_; _i_++) if (_a_.data[_i_] == _v_) _f_ = true; \
    _f_; \
})

#define tsc_array_index_of_i32(arr, val) ({ \
    Array_i32 _a_ = (arr); int32_t _v_ = (val); ptrdiff_t _r_ = -1; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) if (_a_.data[_i_] == _v_) { _r_ = (ptrdiff_t)_i_; break; } \
    _r_; \
})

#define tsc_array_entries_i32(arr) ({ \
    Array_i32 _a_ = (arr); \
    Tuple_i32_i32 *_d_ = (Tuple_i32_i32*)_tsc_arr_data_alloc(_a_.length * sizeof(Tuple_i32_i32)); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { _d_[_i_]._0 = (int32_t)_i_; _d_[_i_]._1 = _a_.data[_i_]; } \
    (Array_Tuple_i32_i32){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_set_i32(arr, src, offset) do { \
    Array_i32 *_d_ = (arr); Array_i32 _s_ = (src); size_t _off_ = (size_t)(offset); \
    for (size_t _i_ = 0; _i_ < _s_.length && _off_ + _i_ < _d_->length; _i_++) \
        _d_->data[_off_ + _i_] = _s_.data[_i_]; \
} while(0)

#define tsc_array_find_i32(arr, pred) ({ \
    Array_i32 _a_ = (arr); \
    opt_ref_i32 _r_ = {false, NULL}; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) \
        if ((pred)(_a_.data[_i_])) { _r_ = (opt_ref_i32){true, &_a_.data[_i_]}; break; } \
    _r_; \
})

#define tsc_array_find_index_i32(arr, pred) ({ \
    Array_i32 _a_ = (arr); ptrdiff_t _r_ = -1; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) \
        if ((pred)(_a_.data[_i_])) { _r_ = (ptrdiff_t)_i_; break; } \
    _r_; \
})

#define tsc_array_every_i32(arr, pred) ({ \
    Array_i32 _a_ = (arr); bool _r_ = true; \
    for (size_t _i_ = 0; _i_ < _a_.length && _r_; _i_++) if (!(pred)(_a_.data[_i_])) _r_ = false; \
    _r_; \
})

#define tsc_array_some_i32(arr, pred) ({ \
    Array_i32 _a_ = (arr); bool _r_ = false; \
    for (size_t _i_ = 0; _i_ < _a_.length && !_r_; _i_++) if ((pred)(_a_.data[_i_])) _r_ = true; \
    _r_; \
})

#define tsc_array_foreach_i32(arr, fn) do { \
    Array_i32 _a_ = (arr); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) (fn)(_a_.data[_i_]); \
} while(0)

#define tsc_array_foreach_string(arr, fn) do { \
    Array_string _a_ = (arr); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) (fn)(&_a_.data[_i_]); \
} while(0)

#define tsc_array_find_string(arr, pred) ({ \
    Array_string _a_ = (arr); \
    opt_ref_string _r_ = {false, NULL}; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) \
        if ((pred)(&_a_.data[_i_])) { _r_ = (opt_ref_string){true, &_a_.data[_i_]}; break; } \
    _r_; \
})

#define tsc_array_find_index_string(arr, pred) ({ \
    Array_string _a_ = (arr); ptrdiff_t _r_ = -1; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) \
        if ((pred)(&_a_.data[_i_])) { _r_ = (ptrdiff_t)_i_; break; } \
    _r_; \
})

#define tsc_array_every_string(arr, pred) ({ \
    Array_string _a_ = (arr); bool _r_ = true; \
    for (size_t _i_ = 0; _i_ < _a_.length && _r_; _i_++) if (!(pred)(&_a_.data[_i_])) _r_ = false; \
    _r_; \
})

#define tsc_array_some_string(arr, pred) ({ \
    Array_string _a_ = (arr); bool _r_ = false; \
    for (size_t _i_ = 0; _i_ < _a_.length && !_r_; _i_++) if ((pred)(&_a_.data[_i_])) _r_ = true; \
    _r_; \
})

#define tsc_array_filter_string(arr, pred) ({ \
    Array_string _a_ = (arr); \
    Array_string _r_ = {NULL, 0, 0}; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { \
        if ((pred)(&_a_.data[_i_])) { \
            if (_r_.length >= _r_.capacity) { \
                size_t _nc_ = _r_.capacity == 0 ? 8 : _r_.capacity * 2; \
                _r_.data = (String*)_tsc_arr_data_realloc(_r_.data, _nc_ * sizeof(String)); _r_.capacity = _nc_; \
            } \
            _r_.data[_r_.length++] = _a_.data[_i_]; \
        } \
    } \
    _r_; \
})

#define tsc_array_map_string_string(arr, fn) ({ \
    Array_string _a_ = (arr); \
    String *_d_ = (String*)_tsc_arr_data_alloc(_a_.length * sizeof(String)); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _d_[_i_] = (fn)(&_a_.data[_i_]); \
    (Array_string){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_reduce_string_string(arr, fn, init) ({ \
    Array_string _a_ = (arr); String _acc_ = (init); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _acc_ = (fn)(_acc_, &_a_.data[_i_]); \
    _acc_; \
})

static int (*_tsc_cmp_string_user)(String*, String*) = NULL;

static inline int _tsc_cmp_string_user_adapter(const void *a, const void *b) {
    return ((int(*)(String*, String*))_tsc_cmp_string_user)((String*)a, (String*)b);
}

#define tsc_array_sort_string(arr, cmp) ({ \
    Array_string *_a_ = (arr); \
    if ((cmp) == NULL) { qsort(_a_->data, _a_->length, sizeof(String), _tsc_cmp_string_asc); } \
    else { _tsc_cmp_string_user = (void*)(cmp); qsort(_a_->data, _a_->length, sizeof(String), _tsc_cmp_string_user_adapter); } \
    *_a_; \
})

#define tsc_array_filter_i32(arr, pred) ({ \
    Array_i32 _a_ = (arr); \
    Array_i32 _r_ = {NULL, 0, 0}; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { \
        if ((pred)(_a_.data[_i_])) { \
            if (_r_.length >= _r_.capacity) { \
                size_t _nc_ = _r_.capacity == 0 ? 8 : _r_.capacity * 2; \
                _r_.data = (int32_t*)_tsc_arr_data_realloc(_r_.data, _nc_ * sizeof(int32_t)); _r_.capacity = _nc_; \
            } \
            _r_.data[_r_.length++] = _a_.data[_i_]; \
        } \
    } \
    _r_; \
})

#define tsc_array_map_i32_i32(arr, fn) ({ \
    Array_i32 _a_ = (arr); \
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_a_.length * sizeof(int32_t)); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _d_[_i_] = (fn)(_a_.data[_i_]); \
    (Array_i32){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_reduce_i32_i32(arr, fn, init) ({ \
    Array_i32 _a_ = (arr); int32_t _acc_ = (init); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _acc_ = (fn)(_acc_, _a_.data[_i_]); \
    _acc_; \
})
#define tsc_array_reduce_i32_string(arr, fn, init) ({ \
    Array_i32 _a_ = (arr); String _acc_ = (init); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _acc_ = (fn)(_acc_, _a_.data[_i_]); \
    _acc_; \
})
#define tsc_array_reduce_right_i32_i32(arr, fn, init) ({ \
    Array_i32 _a_ = (arr); int32_t _acc_ = (init); \
    for (size_t _i_ = _a_.length; _i_ > 0; _i_--) _acc_ = (fn)(_acc_, _a_.data[_i_ - 1]); \
    _acc_; \
})

#define tsc_array_shift_i32(arr) ({ \
    Array_i32 *_a_ = (arr); \
    opt_i32 _r_ = {false, 0}; \
    if (_a_->length > 0) { \
        _r_ = (opt_i32){true, _a_->data[0]}; \
        memmove(_a_->data, _a_->data + 1, (_a_->length - 1) * sizeof(int32_t)); \
        _a_->length--; \
    } \
    _r_; \
})

#define tsc_array_unshift_i32(arr, val) do { \
    Array_i32 *_a_ = (arr); int32_t _v_ = (val); \
    if (_a_->length >= _a_->capacity) { \
        size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; \
        _a_->data = (int32_t*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(int32_t)); _a_->capacity = _nc_; \
    } \
    memmove(_a_->data + 1, _a_->data, _a_->length * sizeof(int32_t)); \
    _a_->data[0] = _v_; _a_->length++; \
} while(0)

#define tsc_array_splice_i32(arr, start, del_cnt, ...) ({ \
    Array_i32 *_a_ = (arr); \
    int32_t _s_ = (start); if (_s_ < 0) _s_ = (int32_t)_a_->length + _s_; \
    if (_s_ < 0) _s_ = 0; if ((size_t)_s_ > _a_->length) _s_ = (int32_t)_a_->length; \
    int32_t _dc_ = (del_cnt); if (_dc_ < 0) _dc_ = 0; \
    if ((size_t)_dc_ > _a_->length - (size_t)_s_) _dc_ = (int32_t)(_a_->length - (size_t)_s_); \
    int32_t _ins_[] = {__VA_ARGS__}; size_t _ni_ = sizeof(_ins_) / sizeof(int32_t); \
    Array_i32 _r_ = {NULL, 0, 0}; \
    if (_dc_ > 0) { \
        _r_.data = (int32_t*)_tsc_arr_data_alloc((size_t)_dc_ * sizeof(int32_t)); \
        memcpy(_r_.data, _a_->data + _s_, (size_t)_dc_ * sizeof(int32_t)); \
        _r_.length = (size_t)_dc_; _r_.capacity = (size_t)_dc_; \
    } \
    size_t _tail_ = _a_->length - (size_t)_s_ - (size_t)_dc_; \
    size_t _new_len_ = (size_t)_s_ + _ni_ + _tail_; \
    if (_new_len_ > _a_->capacity) { \
        size_t _nc_ = _new_len_ * 2; \
        _a_->data = (int32_t*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(int32_t)); _a_->capacity = _nc_; \
    } \
    if (_ni_ != (size_t)_dc_) { \
        memmove(_a_->data + _s_ + _ni_, _a_->data + _s_ + _dc_, _tail_ * sizeof(int32_t)); \
    } \
    memcpy(_a_->data + _s_, _ins_, _ni_ * sizeof(int32_t)); \
    _a_->length = _new_len_; \
    _r_; \
})

#define tsc_array_at_i32(arr, idx) ({ \
    Array_i32 _a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0) _i_ = (int32_t)_a_.length + _i_; \
    _a_.data[(size_t)_i_]; \
})

#define tsc_array_with_i32(arr, idx, val) ({ \
    Array_i32 _a_ = (arr); int32_t _i_ = (idx); int32_t _v_ = (val); \
    if (_i_ < 0) _i_ = (int32_t)_a_.length + _i_; \
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_a_.length * sizeof(int32_t)); \
    memcpy(_d_, _a_.data, _a_.length * sizeof(int32_t)); \
    _d_[(size_t)_i_] = _v_; \
    (Array_i32){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_last_index_of_i32(arr, val) ({ \
    Array_i32 _a_ = (arr); int32_t _v_ = (val); ptrdiff_t _r_ = -1; \
    for (size_t _i_ = _a_.length; _i_ > 0; _i_--) \
        if (_a_.data[_i_ - 1] == _v_) { _r_ = (ptrdiff_t)(_i_ - 1); break; } \
    _r_; \
})

#define tsc_array_join_i32(arr, sep) ({ \
    Array_i32 _a_ = (arr); String _sep_ = (sep); \
    String _jr_; \
    if (_a_.length == 0) { char *_b_ = (char*)_tsc_xmalloc(1); _b_[0] = '\0'; _jr_ = _tsc_str_make(_b_, 0, 1); } \
    else { \
        char _buf_[16]; int _len_ = snprintf(_buf_, sizeof(_buf_), "%d", _a_.data[0]); \
        size_t _total_ = (size_t)_len_; \
        for (size_t _i_ = 1; _i_ < _a_.length; _i_++) { \
            _total_ += _sep_.length + 16; \
        } \
        char *_out_ = (char*)_tsc_xmalloc(_total_ + 1); \
        int _w_ = snprintf(_out_, _total_ + 1, "%d", _a_.data[0]); \
        for (size_t _i_ = 1; _i_ < _a_.length; _i_++) { \
            memcpy(_out_ + _w_, _sep_.data, _sep_.length); _w_ += (int)_sep_.length; \
            _w_ += snprintf(_out_ + _w_, _total_ + 1 - _w_, "%d", _a_.data[_i_]); \
        } \
        _jr_ = _tsc_str_make(_out_, (size_t)_w_, (size_t)_w_ + 1); \
    } \
    _jr_; \
})

#define tsc_array_flat_i32(arr) ({ \
    Array_i32 _a_ = (arr); \
    size_t _total_ = 0; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _total_++; \
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_total_ * sizeof(int32_t)); \
    size_t _pos_ = 0; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _d_[_pos_++] = _a_.data[_i_]; \
    (Array_i32){ .data = _d_, .length = _total_, .capacity = _total_ }; \
})

#define tsc_array_flat_Array_i32(arr) ({ \
    Array_Array_i32 _a_ = (arr); \
    size_t _total_ = 0; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _total_ += _a_.data[_i_].length; \
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_total_ * sizeof(int32_t)); \
    size_t _pos_ = 0; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { \
        for (size_t _j_ = 0; _j_ < _a_.data[_i_].length; _j_++) \
            _d_[_pos_++] = _a_.data[_i_].data[_j_]; \
    } \
    (Array_i32){ .data = _d_, .length = _total_, .capacity = _total_ }; \
})

#define tsc_array_find_last_i32(arr, pred) ({ \
    Array_i32 _a_ = (arr); \
    opt_ref_i32 _r_ = {false, NULL}; \
    for (size_t _i_ = _a_.length; _i_ > 0; _i_--) \
        if ((pred)(_a_.data[_i_ - 1])) { _r_ = (opt_ref_i32){true, &_a_.data[_i_ - 1]}; break; } \
    _r_; \
})

#define tsc_array_find_last_index_i32(arr, pred) ({ \
    Array_i32 _a_ = (arr); ptrdiff_t _r_ = -1; \
    for (size_t _i_ = _a_.length; _i_ > 0; _i_--) \
        if ((pred)(_a_.data[_i_ - 1])) { _r_ = (ptrdiff_t)(_i_ - 1); break; } \
    _r_; \
})

#define tsc_array_flat_map_i32_i32(arr, fn) ({ \
    Array_i32 _a_ = (arr); \
    Array_i32 _r_ = {NULL, 0, 0}; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { \
        Array_i32 _chunk_ = (fn)(_a_.data[_i_]); \
        for (size_t _j_ = 0; _j_ < _chunk_.length; _j_++) { \
            if (_r_.length >= _r_.capacity) { \
                size_t _nc_ = _r_.capacity == 0 ? 8 : _r_.capacity * 2; \
                _r_.data = (int32_t*)_tsc_arr_data_realloc(_r_.data, _nc_ * sizeof(int32_t)); _r_.capacity = _nc_; \
            } \
            _r_.data[_r_.length++] = _chunk_.data[_j_]; \
        } \
        if (_chunk_.capacity > 0) _tsc_arr_data_free(_chunk_.data); \
    } \
    _r_; \
})

#define tsc_array_to_reversed_i32(arr) ({ \
    Array_i32 _a_ = (arr); \
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_a_.length * sizeof(int32_t)); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _d_[_i_] = _a_.data[_a_.length - 1 - _i_]; \
    (Array_i32){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_to_sorted_i32(arr) ({ \
    Array_i32 _a_ = (arr); \
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_a_.length * sizeof(int32_t)); \
    memcpy(_d_, _a_.data, _a_.length * sizeof(int32_t)); \
    qsort(_d_, _a_.length, sizeof(int32_t), _tsc_cmp_i32_asc); \
    (Array_i32){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_to_spliced_i32(arr, start, del_cnt, ...) ({ \
    Array_i32 _a_ = (arr); \
    int32_t _s_ = (start); if (_s_ < 0) _s_ = (int32_t)_a_.length + _s_; \
    if (_s_ < 0) _s_ = 0; if ((size_t)_s_ > _a_.length) _s_ = (int32_t)_a_.length; \
    int32_t _dc_ = (del_cnt); if (_dc_ < 0) _dc_ = 0; \
    if ((size_t)_dc_ > _a_.length - (size_t)_s_) _dc_ = (int32_t)(_a_.length - (size_t)_s_); \
    int32_t _ins_[] = {__VA_ARGS__}; size_t _ni_ = sizeof(_ins_) / sizeof(int32_t); \
    size_t _new_len_ = (size_t)_s_ + _ni_ + (_a_.length - (size_t)_s_ - (size_t)_dc_); \
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_new_len_ * sizeof(int32_t)); \
    memcpy(_d_, _a_.data, (size_t)_s_ * sizeof(int32_t)); \
    memcpy(_d_ + _s_, _ins_, _ni_ * sizeof(int32_t)); \
    memcpy(_d_ + _s_ + _ni_, _a_.data + _s_ + _dc_, (_a_.length - (size_t)_s_ - (size_t)_dc_) * sizeof(int32_t)); \
    (Array_i32){ .data = _d_, .length = _new_len_, .capacity = _new_len_ }; \
})

#define tsc_array_remove_i32(arr, idx) ({ \
    Array_i32 *_a_ = (arr); size_t _i_ = (size_t)(idx); \
    int32_t _v_ = _a_->data[_i_]; \
    memmove(_a_->data + _i_, _a_->data + _i_ + 1, (_a_->length - _i_ - 1) * sizeof(int32_t)); \
    _a_->length--; _v_; \
})

#define tsc_array_resize_i32(arr, new_len, def_val) do { \
    Array_i32 *_a_ = (arr); size_t _nl_ = (size_t)(new_len); int32_t _dv_ = (def_val); \
    if (_nl_ > _a_->capacity) { \
        int32_t *_nd_ = (int32_t*)_tsc_arr_data_alloc(_nl_ * sizeof(int32_t)); \
        if (_a_->length > 0) memcpy(_nd_, _a_->data, _a_->length * sizeof(int32_t)); \
        for (size_t _i_ = _a_->length; _i_ < _nl_; _i_++) _nd_[_i_] = _dv_; \
        if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); \
        _a_->data = _nd_; _a_->capacity = _nl_; \
    } else if (_nl_ > _a_->length) { \
        for (size_t _i_ = _a_->length; _i_ < _nl_; _i_++) _a_->data[_i_] = _dv_; \
    } \
    _a_->length = _nl_; \
} while(0)

#define tsc_array_reallocate_i32(arr, new_cap) do { \
    Array_i32 *_a_ = (arr); size_t _nc_ = (size_t)(new_cap); \
    int32_t *_nd_ = (int32_t*)_tsc_arr_data_alloc(_nc_ * sizeof(int32_t)); \
    size_t _cp_ = _a_->length < _nc_ ? _a_->length : _nc_; \
    if (_cp_ > 0) memcpy(_nd_, _a_->data, _cp_ * sizeof(int32_t)); \
    if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); \
    _a_->data = _nd_; _a_->capacity = _nc_; \
    if (_a_->length > _nc_) _a_->length = _nc_; \
} while(0)

/* Array_string helpers (minimal set) */
#define tsc_array_free_string(arr) do { \
    Array_string *_a_ = (arr); \
    if (_a_->data) { \
        if (_a_->capacity > 0) { \
            for (size_t _i_ = 0; _i_ < _a_->length; _i_++) \
                tsc_string_release(_a_->data[_i_]); \
            _tsc_arr_data_free(_a_->data); \
        } \
    } \
    _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; \
} while(0)

#define tsc_array_push_string(arr, val) do { \
    Array_string *_a_ = (arr); String _v_ = (val); \
    if (_a_->length >= _a_->capacity) { \
        size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; \
        _a_->data = (String*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(String)); \
        _a_->capacity = _nc_; \
    } \
    _a_->data[_a_->length++] = _v_; \
} while(0)

#define tsc_array_pop_string(arr) ({ \
    Array_string *_a_ = (arr); \
    opt_string _r_ = {false, _tsc_str_make(NULL, 0, 0)}; \
    if (_a_->length > 0) { _r_ = (opt_string){true, _a_->data[--_a_->length]}; } \
    _r_; \
})

#define tsc_array_remove_string(arr, idx) ({ \
    Array_string *_a_ = (arr); size_t _i_ = (size_t)(idx); \
    String _v_ = _a_->data[_i_]; \
    memmove(_a_->data + _i_, _a_->data + _i_ + 1, (_a_->length - _i_ - 1) * sizeof(String)); \
    _a_->length--; _v_; \
})

#define tsc_array_slice_string(arr, start, end_idx) ({ \
    Array_string _a_ = (arr); int32_t _s_ = (start), _e_ = (end_idx); \
    if (_s_ < 0) _s_ = 0; if (_e_ > (int32_t)_a_.length) _e_ = (int32_t)_a_.length; \
    size_t _n_ = (_s_ < _e_) ? (size_t)(_e_ - _s_) : 0; \
    String *_d_ = (String*)_tsc_arr_data_alloc(_n_ * sizeof(String)); \
    if (_n_) { memcpy(_d_, _a_.data + _s_, _n_ * sizeof(String)); \
               for (size_t _i_ = 0; _i_ < _n_; _i_++) tsc_string_retain(_d_[_i_]); } \
    (Array_string){ .data = _d_, .length = _n_, .capacity = _n_ }; \
})

// ---- f64 (double) array macros ----
static int _tsc_cmp_f64_asc(const void *a, const void *b) {
    double x = *(const double*)a, y = *(const double*)b;
    return (x > y) - (x < y);
}

#define tsc_array_values_f64(arr) ({ \
    Array_f64 _a_ = (arr); \
    size_t _n_ = _a_.length; \
    double *_d_ = (double*)_tsc_arr_data_alloc(_n_ * sizeof(double)); \
    if (_n_) memcpy(_d_, _a_.data, _n_ * sizeof(double)); \
    (Array_f64){ .data = _d_, .length = _n_, .capacity = _n_ }; \
})

#define tsc_array_at_f64(arr, idx) ({ \
    Array_f64 _a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0) _i_ = (int32_t)_a_.length + _i_; \
    _a_.data[(size_t)_i_]; \
})

#define tsc_array_with_f64(arr, idx, val) ({ \
    Array_f64 _a_ = (arr); int32_t _i_ = (idx); double _v_ = (val); \
    if (_i_ < 0) _i_ = (int32_t)_a_.length + _i_; \
    double *_d_ = (double*)_tsc_arr_data_alloc(_a_.length * sizeof(double)); \
    memcpy(_d_, _a_.data, _a_.length * sizeof(double)); \
    _d_[(size_t)_i_] = _v_; \
    (Array_f64){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_last_index_of_f64(arr, val) ({ \
    Array_f64 _a_ = (arr); double _v_ = (val); ptrdiff_t _r_ = -1; \
    for (size_t _i_ = _a_.length; _i_ > 0; _i_--) \
        if (_a_.data[_i_ - 1] == _v_) { _r_ = (ptrdiff_t)(_i_ - 1); break; } \
    _r_; \
})

#define tsc_array_join_f64(arr, sep) ({ \
    Array_f64 _a_ = (arr); String _sep_ = (sep); \
    String _jr_; \
    if (_a_.length == 0) { char *_b_ = (char*)_tsc_xmalloc(1); _b_[0] = '\0'; _jr_ = _tsc_str_make(_b_, 0, 1); } \
    else { \
        char _buf_[32]; int _len_ = tsc_format_double(_buf_, sizeof(_buf_), _a_.data[0]); \
        size_t _total_ = (size_t)_len_; \
        for (size_t _i_ = 1; _i_ < _a_.length; _i_++) _total_ += _sep_.length + 32; \
        char *_out_ = (char*)_tsc_xmalloc(_total_ + 1); \
        int _w_ = tsc_format_double(_out_, _total_ + 1, _a_.data[0]); \
        for (size_t _i_ = 1; _i_ < _a_.length; _i_++) { \
            memcpy(_out_ + _w_, _sep_.data, _sep_.length); _w_ += (int)_sep_.length; \
            _w_ += tsc_format_double(_out_ + _w_, _total_ + 1 - (size_t)_w_, _a_.data[_i_]); \
        } \
        _jr_ = _tsc_str_make(_out_, (size_t)_w_, (size_t)_w_ + 1); \
    } \
    _jr_; \
})

#define tsc_array_map_i32_f64(arr, fn) ({ \
    Array_i32 _a_ = (arr); \
    double *_d_ = (double*)_tsc_arr_data_alloc(_a_.length * sizeof(double)); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _d_[_i_] = (fn)(_a_.data[_i_]); \
    (Array_f64){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_map_f64_f64(arr, fn) ({ \
    Array_f64 _a_ = (arr); \
    double *_d_ = (double*)_tsc_arr_data_alloc(_a_.length * sizeof(double)); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _d_[_i_] = (fn)(_a_.data[_i_]); \
    (Array_f64){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_reduce_f64_string(arr, fn, init) ({ \
    Array_f64 _a_ = (arr); String _acc_ = (init); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _acc_ = (fn)(_acc_, _a_.data[_i_]); \
    _acc_; \
})

#define tsc_array_reduce_i32_f64(arr, fn, init) ({ \
    Array_i32 _a_ = (arr); double _acc_ = (init); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _acc_ = (fn)(_acc_, _a_.data[_i_]); \
    _acc_; \
})

#define tsc_array_reduce_right_i32_f64(arr, fn, init) ({ \
    Array_i32 _a_ = (arr); double _acc_ = (init); \
    for (size_t _i_ = _a_.length; _i_ > 0; _i_--) _acc_ = (fn)(_acc_, _a_.data[_i_ - 1]); \
    _acc_; \
})

#define tsc_array_shift_f64(arr) ({ \
    Array_f64 *_a_ = (arr); \
    opt_f64 _r_ = {false, 0}; \
    if (_a_->length > 0) { \
        _r_ = (opt_f64){true, _a_->data[0]}; \
        memmove(_a_->data, _a_->data + 1, (_a_->length - 1) * sizeof(double)); \
        _a_->length--; \
    } \
    _r_; \
})

#define tsc_array_unshift_f64(arr, val) do { \
    Array_f64 *_a_ = (arr); double _v_ = (val); \
    if (_a_->length >= _a_->capacity) { \
        size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; \
        _a_->data = (double*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(double)); _a_->capacity = _nc_; \
    } \
    memmove(_a_->data + 1, _a_->data, _a_->length * sizeof(double)); \
    _a_->data[0] = _v_; _a_->length++; \
} while(0)

#define tsc_array_splice_f64(arr, start, del_cnt, ...) ({ \
    Array_f64 *_a_ = (arr); \
    int32_t _s_ = (start); if (_s_ < 0) _s_ = (int32_t)_a_->length + _s_; \
    if (_s_ < 0) _s_ = 0; if ((size_t)_s_ > _a_->length) _s_ = (int32_t)_a_->length; \
    int32_t _dc_ = (del_cnt); if (_dc_ < 0) _dc_ = 0; \
    if ((size_t)_dc_ > _a_->length - (size_t)_s_) _dc_ = (int32_t)(_a_->length - (size_t)_s_); \
    double _ins_[] = {__VA_ARGS__}; size_t _ni_ = sizeof(_ins_) / sizeof(double); \
    Array_f64 _r_ = {NULL, 0, 0}; \
    if (_dc_ > 0) { \
        _r_.data = (double*)_tsc_arr_data_alloc((size_t)_dc_ * sizeof(double)); \
        memcpy(_r_.data, _a_->data + _s_, (size_t)_dc_ * sizeof(double)); \
        _r_.length = (size_t)_dc_; _r_.capacity = (size_t)_dc_; \
    } \
    size_t _tail_ = _a_->length - (size_t)_s_ - (size_t)_dc_; \
    size_t _new_len_ = (size_t)_s_ + _ni_ + _tail_; \
    if (_new_len_ > _a_->capacity) { \
        size_t _nc_ = _new_len_ * 2; \
        _a_->data = (double*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(double)); _a_->capacity = _nc_; \
    } \
    if (_ni_ != (size_t)_dc_) { \
        memmove(_a_->data + _s_ + _ni_, _a_->data + _s_ + _dc_, _tail_ * sizeof(double)); \
    } \
    memcpy(_a_->data + _s_, _ins_, _ni_ * sizeof(double)); \
    _a_->length = _new_len_; \
    _r_; \
})

#define tsc_array_flat_f64(arr) ({ \
    Array_f64 _a_ = (arr); \
    size_t _total_ = 0; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _total_++; \
    double *_d_ = (double*)_tsc_arr_data_alloc(_total_ * sizeof(double)); \
    size_t _pos_ = 0; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _d_[_pos_++] = _a_.data[_i_]; \
    (Array_f64){ .data = _d_, .length = _total_, .capacity = _total_ }; \
})

#define tsc_array_flat_map_f64_f64(arr, fn) ({ \
    Array_f64 _a_ = (arr); \
    Array_f64 _r_ = {NULL, 0, 0}; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { \
        Array_f64 _chunk_ = (fn)(_a_.data[_i_]); \
        for (size_t _j_ = 0; _j_ < _chunk_.length; _j_++) { \
            if (_r_.length >= _r_.capacity) { \
                size_t _nc_ = _r_.capacity == 0 ? 8 : _r_.capacity * 2; \
                _r_.data = (double*)_tsc_arr_data_realloc(_r_.data, _nc_ * sizeof(double)); _r_.capacity = _nc_; \
            } \
            _r_.data[_r_.length++] = _chunk_.data[_j_]; \
        } \
        if (_chunk_.capacity > 0) _tsc_arr_data_free(_chunk_.data); \
    } \
    _r_; \
})

#define tsc_array_find_last_f64(arr, pred) ({ \
    Array_f64 _a_ = (arr); \
    opt_ref_f64 _r_ = {false, NULL}; \
    for (size_t _i_ = _a_.length; _i_ > 0; _i_--) \
        if ((pred)(_a_.data[_i_ - 1])) { _r_ = (opt_ref_f64){true, &_a_.data[_i_ - 1]}; break; } \
    _r_; \
})

#define tsc_array_find_last_index_f64(arr, pred) ({ \
    Array_f64 _a_ = (arr); ptrdiff_t _r_ = -1; \
    for (size_t _i_ = _a_.length; _i_ > 0; _i_--) \
        if ((pred)(_a_.data[_i_ - 1])) { _r_ = (ptrdiff_t)(_i_ - 1); break; } \
    _r_; \
})

#define tsc_array_to_reversed_f64(arr) ({ \
    Array_f64 _a_ = (arr); \
    double *_d_ = (double*)_tsc_arr_data_alloc(_a_.length * sizeof(double)); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _d_[_i_] = _a_.data[_a_.length - 1 - _i_]; \
    (Array_f64){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_to_sorted_f64(arr) ({ \
    Array_f64 _a_ = (arr); \
    double *_d_ = (double*)_tsc_arr_data_alloc(_a_.length * sizeof(double)); \
    memcpy(_d_, _a_.data, _a_.length * sizeof(double)); \
    qsort(_d_, _a_.length, sizeof(double), _tsc_cmp_f64_asc); \
    (Array_f64){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_to_spliced_f64(arr, start, del_cnt, ...) ({ \
    Array_f64 _a_ = (arr); \
    int32_t _s_ = (start); if (_s_ < 0) _s_ = (int32_t)_a_.length + _s_; \
    if (_s_ < 0) _s_ = 0; if ((size_t)_s_ > _a_.length) _s_ = (int32_t)_a_.length; \
    int32_t _dc_ = (del_cnt); if (_dc_ < 0) _dc_ = 0; \
    if ((size_t)_dc_ > _a_.length - (size_t)_s_) _dc_ = (int32_t)(_a_.length - (size_t)_s_); \
    double _ins_[] = {__VA_ARGS__}; size_t _ni_ = sizeof(_ins_) / sizeof(double); \
    size_t _new_len_ = (size_t)_s_ + _ni_ + (_a_.length - (size_t)_s_ - (size_t)_dc_); \
    double *_d_ = (double*)_tsc_arr_data_alloc(_new_len_ * sizeof(double)); \
    memcpy(_d_, _a_.data, (size_t)_s_ * sizeof(double)); \
    memcpy(_d_ + _s_, _ins_, _ni_ * sizeof(double)); \
    memcpy(_d_ + _s_ + _ni_, _a_.data + _s_ + _dc_, (_a_.length - (size_t)_s_ - (size_t)_dc_) * sizeof(double)); \
    (Array_f64){ .data = _d_, .length = _new_len_, .capacity = _new_len_ }; \
})

static double (*_tsc_cmp_f64_user)(double, double) = NULL;
static int _tsc_cmp_f64_user_adapter(const void *a, const void *b) {
    return (int)_tsc_cmp_f64_user(*(const double*)a, *(const double*)b);
}

#define tsc_array_create_f64(cap) ({ \
    size_t _c_ = (size_t)(cap); \
    double *_d_ = (double*)_tsc_arr_data_alloc(_c_ * sizeof(double)); \
    (Array_f64){ .data = _d_, .length = 0, .capacity = _c_ }; \
})

#define tsc_array_free_f64(arr) do { \
    Array_f64 *_a_ = (arr); \
    if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); \
    _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; \
} while(0)

#define tsc_array_push_f64(arr, val) do { \
    Array_f64 *_a_ = (arr); double _v_ = (val); \
    if (_a_->length >= _a_->capacity) { \
        size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; \
        _a_->data = (double*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(double)); \
        _a_->capacity = _nc_; \
    } \
    _a_->data[_a_->length++] = _v_; \
} while(0)

#define tsc_array_pop_f64(arr) ({ \
    Array_f64 *_a_ = (arr); \
    opt_f64 _r_ = {false, 0}; \
    if (_a_->length > 0) { _r_ = (opt_f64){true, _a_->data[--_a_->length]}; } \
    _r_; \
})

#define tsc_array_concat_f64(a, b) ({ \
    Array_f64 _a_ = (a), _b_ = (b); \
    size_t _n_ = _a_.length + _b_.length; \
    double *_d_ = (double*)_tsc_arr_data_alloc(_n_ * sizeof(double)); \
    memcpy(_d_, _a_.data, _a_.length * sizeof(double)); \
    memcpy(_d_ + _a_.length, _b_.data, _b_.length * sizeof(double)); \
    (Array_f64){ .data = _d_, .length = _n_, .capacity = _n_ }; \
})

#define tsc_array_slice_f64(arr, start, end_idx) ({ \
    Array_f64 _a_ = (arr); int32_t _s_ = (start), _e_ = (end_idx); \
    if (_s_ < 0) _s_ = 0; if (_e_ > (int32_t)_a_.length) _e_ = (int32_t)_a_.length; \
    size_t _n_ = (_s_ < _e_) ? (size_t)(_e_ - _s_) : 0; \
    double *_d_ = (double*)_tsc_arr_data_alloc(_n_ * sizeof(double)); \
    if (_n_) memcpy(_d_, _a_.data + _s_, _n_ * sizeof(double)); \
    (Array_f64){ .data = _d_, .length = _n_, .capacity = _n_ }; \
})

#define tsc_array_fill_f64(arr, val, start, end_idx) ({ \
    Array_f64 *_a_ = (arr); double _v_ = (val); int32_t _s_ = (start), _e_ = (end_idx); \
    if (_s_ < 0) _s_ = 0; if (_e_ > (int32_t)_a_->length) _e_ = (int32_t)_a_->length; \
    for (int32_t _i_ = _s_; _i_ < _e_; _i_++) _a_->data[_i_] = _v_; \
    *_a_; \
})

#define tsc_array_reverse_f64(arr) ({ \
    Array_f64 *_a_ = (arr); \
    for (size_t _l_ = 0, _r_ = _a_->length; _l_ < _r_; ) { \
        _r_--; double _t_ = _a_->data[_l_]; _a_->data[_l_++] = _a_->data[_r_]; _a_->data[_r_] = _t_; \
    } \
    *_a_; \
})

#define tsc_array_sort_f64(arr, cmp) ({ \
    Array_f64 *_a_ = (arr); \
    if ((cmp) == NULL) { qsort(_a_->data, _a_->length, sizeof(double), _tsc_cmp_f64_asc); } \
    else { _tsc_cmp_f64_user = (cmp); qsort(_a_->data, _a_->length, sizeof(double), _tsc_cmp_f64_user_adapter); } \
    *_a_; \
})

#define tsc_array_includes_f64(arr, val) ({ \
    Array_f64 _a_ = (arr); double _v_ = (val); bool _f_ = false; \
    for (size_t _i_ = 0; _i_ < _a_.length && !_f_; _i_++) if (_a_.data[_i_] == _v_) _f_ = true; \
    _f_; \
})

#define tsc_array_index_of_f64(arr, val) ({ \
    Array_f64 _a_ = (arr); double _v_ = (val); ptrdiff_t _r_ = -1; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) if (_a_.data[_i_] == _v_) { _r_ = (ptrdiff_t)_i_; break; } \
    _r_; \
})

#define tsc_array_find_f64(arr, pred) ({ \
    Array_f64 _a_ = (arr); \
    opt_ref_f64 _r_ = {false, NULL}; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) \
        if ((pred)(_a_.data[_i_])) { _r_ = (opt_ref_f64){true, &_a_.data[_i_]}; break; } \
    _r_; \
})

#define tsc_array_find_index_f64(arr, pred) ({ \
    Array_f64 _a_ = (arr); ptrdiff_t _r_ = -1; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) \
        if ((pred)(_a_.data[_i_])) { _r_ = (ptrdiff_t)_i_; break; } \
    _r_; \
})

#define tsc_array_every_f64(arr, pred) ({ \
    Array_f64 _a_ = (arr); bool _r_ = true; \
    for (size_t _i_ = 0; _i_ < _a_.length && _r_; _i_++) if (!(pred)(_a_.data[_i_])) _r_ = false; \
    _r_; \
})

#define tsc_array_some_f64(arr, pred) ({ \
    Array_f64 _a_ = (arr); bool _r_ = false; \
    for (size_t _i_ = 0; _i_ < _a_.length && !_r_; _i_++) if ((pred)(_a_.data[_i_])) _r_ = true; \
    _r_; \
})

#define tsc_array_foreach_f64(arr, fn) do { \
    Array_f64 _a_ = (arr); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) (fn)(_a_.data[_i_]); \
} while(0)

#define tsc_array_filter_f64(arr, pred) ({ \
    Array_f64 _a_ = (arr); \
    Array_f64 _r_ = {NULL, 0, 0}; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { \
        if ((pred)(_a_.data[_i_])) { \
            if (_r_.length >= _r_.capacity) { \
                size_t _nc_ = _r_.capacity == 0 ? 8 : _r_.capacity * 2; \
                _r_.data = (double*)_tsc_arr_data_realloc(_r_.data, _nc_ * sizeof(double)); _r_.capacity = _nc_; \
            } \
            _r_.data[_r_.length++] = _a_.data[_i_]; \
        } \
    } \
    _r_; \
})

#define tsc_array_set_f64(arr, src, offset) do { \
    Array_f64 *_d_ = (arr); Array_f64 _s_ = (src); size_t _off_ = (size_t)(offset); \
    for (size_t _i_ = 0; _i_ < _s_.length && _off_ + _i_ < _d_->length; _i_++) \
        _d_->data[_off_ + _i_] = _s_.data[_i_]; \
} while(0)

#define tsc_array_remove_f64(arr, idx) ({ \
    Array_f64 *_a_ = (arr); size_t _i_ = (size_t)(idx); \
    double _v_ = _a_->data[_i_]; \
    memmove(_a_->data + _i_, _a_->data + _i_ + 1, (_a_->length - _i_ - 1) * sizeof(double)); \
    _a_->length--; _v_; \
})

#define tsc_array_resize_f64(arr, new_len, def_val) do { \
    Array_f64 *_a_ = (arr); size_t _nl_ = (size_t)(new_len); double _dv_ = (def_val); \
    if (_nl_ > _a_->capacity) { \
        double *_nd_ = (double*)_tsc_arr_data_alloc(_nl_ * sizeof(double)); \
        if (_a_->length > 0) memcpy(_nd_, _a_->data, _a_->length * sizeof(double)); \
        for (size_t _i_ = _a_->length; _i_ < _nl_; _i_++) _nd_[_i_] = _dv_; \
        if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); \
        _a_->data = _nd_; _a_->capacity = _nl_; \
    } else if (_nl_ > _a_->length) { \
        for (size_t _i_ = _a_->length; _i_ < _nl_; _i_++) _a_->data[_i_] = _dv_; \
    } \
    _a_->length = _nl_; \
} while(0)

#define tsc_array_reallocate_f64(arr, new_cap) do { \
    Array_f64 *_a_ = (arr); size_t _nc_ = (size_t)(new_cap); \
    double *_nd_ = (double*)_tsc_arr_data_alloc(_nc_ * sizeof(double)); \
    size_t _cp_ = _a_->length < _nc_ ? _a_->length : _nc_; \
    if (_cp_ > 0) memcpy(_nd_, _a_->data, _cp_ * sizeof(double)); \
    if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); \
    _a_->data = _nd_; _a_->capacity = _nc_; \
    if (_a_->length > _nc_) _a_->length = _nc_; \
} while(0)

#define tsc_array_get_checked_f64(arr, idx) ({ \
    Array_f64 _a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0 || (size_t)_i_ >= _a_.length) { \
        fprintf(stderr, "panic[E405]: array index %d out of bounds (length %u)\n", _i_, (unsigned)_a_.length); exit(1); } \
    _a_.data[_i_]; \
})

#define tsc_map_group_by_f64(_arr_, _fn_) ({ \
    Array_f64 _a_ = (_arr_); \
    TscMap_string_array_f64 _r_; _r_.size = 0; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { \
        String _k_ = (_fn_)(_a_.data[_i_]); \
        size_t _ki_ = 0; bool _found_ = false; \
        for (; _ki_ < _r_.size; _ki_++) { \
            if (_tsc_str_eq(_r_._keys[_ki_], _k_)) { _found_ = true; break; } \
        } \
        if (!_found_) { \
            _ki_ = _r_.size; \
            _r_._keys[_ki_] = _k_; \
            _r_._vals[_ki_].data = (double*)_tsc_arr_data_alloc(4 * sizeof(double)); \
            _r_._vals[_ki_].length = 0; _r_._vals[_ki_].capacity = 4; \
            _r_.size++; \
        } \
        Array_f64 *_slot_ = &_r_._vals[_ki_]; \
        if (_slot_->length >= _slot_->capacity) { \
            _slot_->capacity *= 2; \
            _slot_->data = (double*)_tsc_arr_data_realloc(_slot_->data, _slot_->capacity * sizeof(double)); } \
        _slot_->data[_slot_->length++] = _a_.data[_i_]; \
    } \
    _r_; })

#define tsc_array_cast_f64_i32(arr) ({ \
    Array_f64 _a_ = (arr); \
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_a_.length * sizeof(int32_t)); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) \
        _d_[_i_] = (int32_t)_a_.data[_i_]; \
    (Array_i32){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_cast_i32_f64(arr) ({ \
    Array_i32 _a_ = (arr); \
    double *_d_ = (double*)_tsc_arr_data_alloc(_a_.length * sizeof(double)); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) \
        _d_[_i_] = (double)_a_.data[_i_]; \
    (Array_f64){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_shift_string(arr) ({ \
    Array_string *_a_ = (arr); \
    opt_string _r_ = {false, _tsc_str_make(NULL, 0, 0)}; \
    if (_a_->length > 0) { \
        _r_ = (opt_string){true, _a_->data[0]}; \
        memmove(_a_->data, _a_->data + 1, (_a_->length - 1) * sizeof(String)); \
        _a_->length--; \
    } \
    _r_; \
})

#define tsc_array_unshift_string(arr, val) do { \
    Array_string *_a_ = (arr); String _v_ = (val); \
    if (_a_->length >= _a_->capacity) { \
        size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; \
        _a_->data = (String*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(String)); _a_->capacity = _nc_; \
    } \
    memmove(_a_->data + 1, _a_->data, _a_->length * sizeof(String)); \
    _a_->data[0] = _v_; _a_->length++; \
} while(0)

#define tsc_array_splice_string(arr, start, del_cnt, ...) ({ \
    Array_string *_a_ = (arr); \
    int32_t _s_ = (start); if (_s_ < 0) _s_ = (int32_t)_a_->length + _s_; \
    if (_s_ < 0) _s_ = 0; if ((size_t)_s_ > _a_->length) _s_ = (int32_t)_a_->length; \
    int32_t _dc_ = (del_cnt); if (_dc_ < 0) _dc_ = 0; \
    if ((size_t)_dc_ > _a_->length - (size_t)_s_) _dc_ = (int32_t)(_a_->length - (size_t)_s_); \
    String _ins_[] = {__VA_ARGS__}; size_t _ni_ = sizeof(_ins_) / sizeof(String); \
    Array_string _r_ = {NULL, 0, 0}; \
    if (_dc_ > 0) { \
        _r_.data = (String*)_tsc_arr_data_alloc((size_t)_dc_ * sizeof(String)); \
        memcpy(_r_.data, _a_->data + _s_, (size_t)_dc_ * sizeof(String)); \
        _r_.length = (size_t)_dc_; _r_.capacity = (size_t)_dc_; \
    } \
    size_t _tail_ = _a_->length - (size_t)_s_ - (size_t)_dc_; \
    size_t _new_len_ = (size_t)_s_ + _ni_ + _tail_; \
    if (_new_len_ > _a_->capacity) { \
        size_t _nc_ = _new_len_ * 2; \
        _a_->data = (String*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(String)); _a_->capacity = _nc_; \
    } \
    if (_ni_ != (size_t)_dc_) { \
        memmove(_a_->data + _s_ + _ni_, _a_->data + _s_ + _dc_, _tail_ * sizeof(String)); \
    } \
    memcpy(_a_->data + _s_, _ins_, _ni_ * sizeof(String)); \
    _a_->length = _new_len_; \
    _r_; \
})

#define tsc_array_at_string(arr, idx) ({ \
    Array_string _a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0) _i_ = (int32_t)_a_.length + _i_; \
    _a_.data[(size_t)_i_]; \
})

#define tsc_array_with_string(arr, idx, val) ({ \
    Array_string _a_ = (arr); int32_t _i_ = (idx); String _v_ = (val); \
    if (_i_ < 0) _i_ = (int32_t)_a_.length + _i_; \
    String *_d_ = (String*)_tsc_arr_data_alloc(_a_.length * sizeof(String)); \
    memcpy(_d_, _a_.data, _a_.length * sizeof(String)); \
    for (size_t _j_ = 0; _j_ < _a_.length; _j_++) tsc_string_retain(_d_[_j_]); \
    tsc_string_retain(_v_); \
    _d_[(size_t)_i_] = _v_; \
    (Array_string){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_last_index_of_string(arr, val) ({ \
    Array_string _a_ = (arr); String _v_ = (val); ptrdiff_t _r_ = -1; \
    for (size_t _i_ = _a_.length; _i_ > 0; _i_--) \
        if (_tsc_str_eq(_a_.data[_i_ - 1], _v_)) { _r_ = (ptrdiff_t)(_i_ - 1); break; } \
    _r_; \
})

static inline int _tsc_cmp_string_asc(const void *a, const void *b) {
    const String *sa = (const String *)a, *sb = (const String *)b;
    size_t min_len = sa->length < sb->length ? sa->length : sb->length;
#ifdef __AVR__
    for (size_t i = 0; i < min_len; i++) {
        unsigned char ca = (unsigned char)_tsc_str_get(sa, i);
        unsigned char cb = (unsigned char)_tsc_str_get(sb, i);
        if (ca != cb) return (int)ca - (int)cb;
    }
#else
    int cmp = memcmp(sa->data, sb->data, min_len);
    if (cmp != 0) return cmp;
#endif
    return (sa->length > sb->length) - (sa->length < sb->length);
}

#define tsc_array_to_sorted_string(arr) ({ \
    Array_string _a_ = (arr); \
    String *_d_ = (String*)_tsc_arr_data_alloc(_a_.length * sizeof(String)); \
    memcpy(_d_, _a_.data, _a_.length * sizeof(String)); \
    for (size_t _j_ = 0; _j_ < _a_.length; _j_++) tsc_string_retain(_d_[_j_]); \
    qsort(_d_, _a_.length, sizeof(String), _tsc_cmp_string_asc); \
    (Array_string){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_join_string(arr, sep) ({ \
    Array_string _a_ = (arr); String _sep_ = (sep); \
    String _jr_; \
    if (_a_.length == 0) { char *_b_ = (char*)_tsc_xmalloc(1); _b_[0] = '\0'; _jr_ = _tsc_str_make(_b_, 0, 1); } \
    else { \
        size_t _total_ = _a_.data[0].length; \
        for (size_t _i_ = 1; _i_ < _a_.length; _i_++) _total_ += _sep_.length + _a_.data[_i_].length; \
        char *_out_ = (char*)_tsc_xmalloc(_total_ + 1); \
        memcpy(_out_, _a_.data[0].data, _a_.data[0].length); \
        size_t _w_ = _a_.data[0].length; \
        for (size_t _i_ = 1; _i_ < _a_.length; _i_++) { \
            memcpy(_out_ + _w_, _sep_.data, _sep_.length); _w_ += _sep_.length; \
            memcpy(_out_ + _w_, _a_.data[_i_].data, _a_.data[_i_].length); _w_ += _a_.data[_i_].length; \
        } \
        _jr_ = _tsc_str_make(_out_, _w_, _w_ + 1); \
    } \
    _jr_; \
})

#define tsc_array_flat_string(arr) ({ \
    Array_string _a_ = (arr); \
    String *_d_ = (String*)_tsc_arr_data_alloc(_a_.length * sizeof(String)); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { _d_[_i_] = _a_.data[_i_]; tsc_string_retain(_d_[_i_]); } \
    (Array_string){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_find_last_string(arr, pred) ({ \
    Array_string _a_ = (arr); \
    opt_ref_string _r_ = {false, NULL}; \
    for (size_t _i_ = _a_.length; _i_ > 0; _i_--) \
        if ((pred)(&_a_.data[_i_ - 1])) { _r_ = (opt_ref_string){true, &_a_.data[_i_ - 1]}; break; } \
    _r_; \
})

#define tsc_array_find_last_index_string(arr, pred) ({ \
    Array_string _a_ = (arr); ptrdiff_t _r_ = -1; \
    for (size_t _i_ = _a_.length; _i_ > 0; _i_--) \
        if ((pred)(&_a_.data[_i_ - 1])) { _r_ = (ptrdiff_t)(_i_ - 1); break; } \
    _r_; \
})

#define tsc_array_flat_map_string_string(arr, fn) ({ \
    Array_string _a_ = (arr); \
    Array_string _r_ = {NULL, 0, 0}; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { \
        Array_string _chunk_ = (fn)(&_a_.data[_i_]); \
        for (size_t _j_ = 0; _j_ < _chunk_.length; _j_++) { \
            if (_r_.length >= _r_.capacity) { \
                size_t _nc_ = _r_.capacity == 0 ? 8 : _r_.capacity * 2; \
                _r_.data = (String*)_tsc_arr_data_realloc(_r_.data, _nc_ * sizeof(String)); _r_.capacity = _nc_; \
            } \
            _r_.data[_r_.length++] = _chunk_.data[_j_]; \
        } \
        if (_chunk_.capacity > 0) _tsc_arr_data_free(_chunk_.data); \
    } \
    _r_; \
})

#define tsc_array_to_reversed_string(arr) ({ \
    Array_string _a_ = (arr); \
    String *_d_ = (String*)_tsc_arr_data_alloc(_a_.length * sizeof(String)); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { _d_[_i_] = _a_.data[_a_.length - 1 - _i_]; tsc_string_retain(_d_[_i_]); } \
    (Array_string){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_to_spliced_string(arr, start, del_cnt, ...) ({ \
    Array_string _a_ = (arr); \
    int32_t _s_ = (start); if (_s_ < 0) _s_ = (int32_t)_a_.length + _s_; \
    if (_s_ < 0) _s_ = 0; if ((size_t)_s_ > _a_.length) _s_ = (int32_t)_a_.length; \
    int32_t _dc_ = (del_cnt); if (_dc_ < 0) _dc_ = 0; \
    if ((size_t)_dc_ > _a_.length - (size_t)_s_) _dc_ = (int32_t)(_a_.length - (size_t)_s_); \
    String _ins_[] = {__VA_ARGS__}; size_t _ni_ = sizeof(_ins_) / sizeof(String); \
    size_t _new_len_ = (size_t)_s_ + _ni_ + (_a_.length - (size_t)_s_ - (size_t)_dc_); \
    String *_d_ = (String*)_tsc_arr_data_alloc(_new_len_ * sizeof(String)); \
    for (size_t _j_ = 0; _j_ < (size_t)_s_; _j_++) { _d_[_j_] = _a_.data[_j_]; tsc_string_retain(_d_[_j_]); } \
    memcpy(_d_ + _s_, _ins_, _ni_ * sizeof(String)); \
    for (size_t _j_ = 0; _j_ < _ni_; _j_++) tsc_string_retain(_d_[_s_ + _j_]); \
    for (size_t _j_ = 0; _j_ < _a_.length - (size_t)_s_ - (size_t)_dc_; _j_++) { \
        _d_[_s_ + _ni_ + _j_] = _a_.data[_s_ + _dc_ + _j_]; tsc_string_retain(_d_[_s_ + _ni_ + _j_]); \
    } \
    (Array_string){ .data = _d_, .length = _new_len_, .capacity = _new_len_ }; \
})


/* keys: returns Array_string of all keys (heap-allocated copy) */
#define tsc_map_keys_string_i32(_m_) ({ \
    const TscMap_string_i32 *_mk_ = (_m_); \
    String *_dk_ = (String*)_tsc_arr_data_alloc(_mk_->size * sizeof(String)); \
    memcpy(_dk_, _mk_->_keys, _mk_->size * sizeof(String)); \
    (Array_string){ .data = _dk_, .length = _mk_->size, .capacity = _mk_->size }; \
})

/* entries: returns Array_MapEntry_string_i32 (heap-allocated copy) */
#define tsc_map_entries_string_i32(_m_) ({ \
    const TscMap_string_i32 *_me_ = (_m_); \
    MapEntry_string_i32 *_de_ = (MapEntry_string_i32*)_tsc_arr_data_alloc(_me_->size * sizeof(MapEntry_string_i32)); \
    for (size_t _i_ = 0; _i_ < _me_->size; _i_++) { _de_[_i_].key = _me_->_keys[_i_]; _de_[_i_].value = _me_->_vals[_i_]; } \
    (Array_MapEntry_string_i32){ .data = _de_, .length = _me_->size, .capacity = _me_->size }; \
})

#define tsc_map_for_each_string_i32(_m_, _fn_) do { \
    const TscMap_string_i32 *_mf_ = (_m_); \
    for (size_t _i_ = 0; _i_ < _mf_->size; _i_++) _fn_(_mf_->_vals[_i_], _mf_->_keys[_i_]); \
} while(0)

#define tsc_map_values_string_i32(_m_) ({ \
    const TscMap_string_i32 *_mv_ = (_m_); \
    int32_t *_dv_ = (int32_t*)_tsc_arr_data_alloc(_mv_->size * sizeof(int32_t)); \
    memcpy(_dv_, _mv_->_vals, _mv_->size * sizeof(int32_t)); \
    (Array_i32){ .data = _dv_, .length = _mv_->size, .capacity = _mv_->size }; \
})

/* -------------------------------------------------------------------------
 * String array runtime macros (mirror of i32 versions)
 * ------------------------------------------------------------------------- */

#define tsc_array_concat_string(a, b) ({ \
    Array_string _a_ = (a), _b_ = (b); \
    size_t _n_ = _a_.length + _b_.length; \
    String *_d_ = (String*)_tsc_arr_data_alloc(_n_ * sizeof(String)); \
    memcpy(_d_, _a_.data, _a_.length * sizeof(String)); \
    memcpy(_d_ + _a_.length, _b_.data, _b_.length * sizeof(String)); \
    (Array_string){ .data = _d_, .length = _n_, .capacity = _n_ }; \
})

#define tsc_array_values_string(arr) ({ \
    Array_string _a_ = (arr); \
    size_t _n_ = _a_.length; \
    String *_d_ = (String*)_tsc_arr_data_alloc(_n_ * sizeof(String)); \
    if (_n_) memcpy(_d_, _a_.data, _n_ * sizeof(String)); \
    (Array_string){ .data = _d_, .length = _n_, .capacity = _n_ }; \
})

#define tsc_array_keys_string(arr) ({ \
    Array_string _a_ = (arr); \
    size_t _n_ = _a_.length; \
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_n_ * sizeof(int32_t)); \
    for (size_t _i_ = 0; _i_ < _n_; _i_++) _d_[_i_] = (int32_t)_i_; \
    (Array_i32){ .data = _d_, .length = _n_, .capacity = _n_ }; \
})

#define tsc_array_fill_string(arr, val, start, end_idx) ({ \
    Array_string *_a_ = (arr); String _v_ = (val); int32_t _s_ = (start), _e_ = (end_idx); \
    if (_s_ < 0) _s_ = 0; if (_e_ > (int32_t)_a_->length) _e_ = (int32_t)_a_->length; \
    for (int32_t _i_ = _s_; _i_ < _e_; _i_++) { tsc_string_release(_a_->data[_i_]); _a_->data[_i_] = _v_; } \
    *_a_; \
})

#define tsc_array_reverse_string(arr) ({ \
    Array_string *_a_ = (arr); \
    for (size_t _l_ = 0, _r_ = _a_->length; _l_ < _r_; ) { \
        _r_--; String _t_ = _a_->data[_l_]; _a_->data[_l_++] = _a_->data[_r_]; _a_->data[_r_] = _t_; \
    } \
    *_a_; \
})

#define tsc_array_includes_string(arr, val) ({ \
    Array_string _a_ = (arr); String _v_ = (val); bool _f_ = false; \
    for (size_t _i_ = 0; _i_ < _a_.length && !_f_; _i_++) if (_tsc_str_eq(_a_.data[_i_], _v_)) _f_ = true; \
    _f_; \
})

#define tsc_array_index_of_string(arr, val) ({ \
    Array_string _a_ = (arr); String _v_ = (val); ptrdiff_t _r_ = -1; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) if (_tsc_str_eq(_a_.data[_i_], _v_)) { _r_ = (ptrdiff_t)_i_; break; } \
    _r_; \
})

#define tsc_array_entries_string(arr) ({ \
    Array_string _a_ = (arr); \
    Tuple_i32_string *_d_ = (Tuple_i32_string*)_tsc_arr_data_alloc(_a_.length * sizeof(Tuple_i32_string)); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { _d_[_i_]._0 = (int32_t)_i_; _d_[_i_]._1 = _a_.data[_i_]; } \
    (Array_Tuple_i32_string){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})

#define tsc_array_set_string(arr, src, offset) do { \
    Array_string *_d_ = (arr); Array_string _s_ = (src); size_t _off_ = (size_t)(offset); \
    for (size_t _i_ = 0; _i_ < _s_.length && _off_ + _i_ < _d_->length; _i_++) \
        _d_->data[_off_ + _i_] = _s_.data[_i_]; \
} while(0)

#define tsc_array_resize_string(arr, new_len, def_val) do { \
    Array_string *_a_ = (arr); size_t _nl_ = (size_t)(new_len); String _dv_ = (def_val); \
    if (_nl_ > _a_->capacity) { \
        String *_nd_ = (String*)_tsc_arr_data_alloc(_nl_ * sizeof(String)); \
        if (_a_->length > 0) memcpy(_nd_, _a_->data, _a_->length * sizeof(String)); \
        for (size_t _i_ = _a_->length; _i_ < _nl_; _i_++) _nd_[_i_] = _dv_; \
        if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); \
        _a_->data = _nd_; _a_->capacity = _nl_; \
    } else if (_nl_ > _a_->length) { \
        for (size_t _i_ = _a_->length; _i_ < _nl_; _i_++) _a_->data[_i_] = _dv_; \
    } \
    _a_->length = _nl_; \
} while(0)

#define tsc_array_reallocate_string(arr, new_cap) do { \
    Array_string *_a_ = (arr); size_t _nc_ = (size_t)(new_cap); \
    String *_nd_ = (String*)_tsc_arr_data_alloc(_nc_ * sizeof(String)); \
    size_t _cp_ = _a_->length < _nc_ ? _a_->length : _nc_; \
    if (_cp_ > 0) memcpy(_nd_, _a_->data, _cp_ * sizeof(String)); \
    if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); \
    _a_->data = _nd_; _a_->capacity = _nc_; \
    if (_a_->length > _nc_) _a_->length = _nc_; \
} while(0)

/* -------------------------------------------------------------------------
 * Map<string, string> — keys, values, entries, forEach
 * ------------------------------------------------------------------------- */

#define tsc_map_keys_string_string(_m_) ({ \
    const TscMap_string_string *_mk_ = (_m_); \
    String *_dk_ = (String*)_tsc_arr_data_alloc(_mk_->size * sizeof(String)); \
    memcpy(_dk_, _mk_->_keys, _mk_->size * sizeof(String)); \
    (Array_string){ .data = _dk_, .length = _mk_->size, .capacity = _mk_->size }; \
})

#define tsc_map_values_string_string(_m_) ({ \
    const TscMap_string_string *_mv_ = (_m_); \
    String *_dv_ = (String*)_tsc_arr_data_alloc(_mv_->size * sizeof(String)); \
    memcpy(_dv_, _mv_->_vals, _mv_->size * sizeof(String)); \
    (Array_string){ .data = _dv_, .length = _mv_->size, .capacity = _mv_->size }; \
})

#define tsc_map_entries_string_string(_m_) ({ \
    const TscMap_string_string *_me_ = (_m_); \
    MapEntry_string_string *_de_ = (MapEntry_string_string*)_tsc_arr_data_alloc(_me_->size * sizeof(MapEntry_string_string)); \
    for (size_t _i_ = 0; _i_ < _me_->size; _i_++) { _de_[_i_].key = _me_->_keys[_i_]; _de_[_i_].value = _me_->_vals[_i_]; } \
    (Array_MapEntry_string_string){ .data = _de_, .length = _me_->size, .capacity = _me_->size }; \
})

#define tsc_map_for_each_string_string(_m_, _fn_) do { \
    const TscMap_string_string *_mf_ = (_m_); \
    for (size_t _i_ = 0; _i_ < _mf_->size; _i_++) _fn_(_mf_->_vals[_i_], _mf_->_keys[_i_]); \
} while(0)

/* StaticMap (#363): fixed-capacity map backed by parallel arrays (no heap).
 * The StaticMap_K_V struct typedef and the tsc_staticmap_<op>_K_V operation
 * functions are generated into the .c output per specialization by codegen
 * (String keys compare via tsc_string_eq, scalars via '=='). */

/* -------------------------------------------------------------------------
 * UTF-8 codepoint iteration
 * ------------------------------------------------------------------------- */
typedef struct { const char *_p; size_t _rem; int _progmem; } TscCodePointIter;

static inline TscCodePointIter tsc_codepoints(String s) {
    int _pm = 0;
#ifdef __AVR__
    if (s.capacity == 0) _pm = 1;
#endif
    (void)_pm;
    return (TscCodePointIter){ ._p = s.data, ._rem = s.length, ._progmem = _pm };
}

static inline char _tsc_iter_getc(const TscCodePointIter *it, size_t i) {
#ifdef __AVR__
    if (it->_progmem) return (char)pgm_read_byte((const uint8_t*)&it->_p[i]);
#endif
    return it->_p[i];
}

static inline bool tsc_codepoints_next(TscCodePointIter *it, uint32_t *out) {
    if (it->_rem == 0) return false;
    unsigned char c = (unsigned char)_tsc_iter_getc(it, 0);
    uint32_t cp; size_t bytes;
    if      (c < 0x80) { cp = c; bytes = 1; }
    else if (c < 0xE0) { cp = c & 0x1F; bytes = 2; }
    else if (c < 0xF0) { cp = c & 0x0F; bytes = 3; }
    else               { cp = c & 0x07; bytes = 4; }
    for (size_t i = 1; i < bytes && i < it->_rem; i++)
        cp = (cp << 6) | ((unsigned char)_tsc_iter_getc(it, i) & 0x3F);
    *out = cp;
    size_t advance = bytes < it->_rem ? bytes : it->_rem;
    it->_p += advance; it->_rem -= advance;
    return true;
}

/* -------------------------------------------------------------------------
 * Grapheme cluster iteration (simplified: one codepoint per grapheme)
 * ------------------------------------------------------------------------- */
typedef struct { TscCodePointIter _cp; } TscGraphemeIter;

static inline TscGraphemeIter tsc_graphemes(String s) {
    return (TscGraphemeIter){ ._cp = tsc_codepoints(s) };
}

static inline bool tsc_graphemes_next(TscGraphemeIter *it, String *out) {
    if (it->_cp._rem == 0) return false;
    const char *start = it->_cp._p;
    uint32_t _cp_dummy;
    tsc_codepoints_next(&it->_cp, &_cp_dummy);
    size_t len = (size_t)(it->_cp._p - start);
#ifdef TSC_EMBEDDED
    char *buf = _tsc_str_alloc(len + 1);
    /* _progmem is only ever set on __AVR__ (tsc_codepoints); the grapheme
     * buffer path used to read pgm_read_byte under plain TSC_EMBEDDED, which
     * broke non-AVR embedded targets (nes, #329). */
#ifdef __AVR__
    if (it->_cp._progmem) {
        for (size_t i = 0; i < len; i++) buf[i] = (char)pgm_read_byte((const uint8_t*)&start[i]);
    } else
#endif
    {
        memcpy(buf, start, len);
    }
#else
    char *buf = (char *)_tsc_xmalloc(len + 1);
    memcpy(buf, start, len);
#endif
    buf[len] = '\0';
    *out = _tsc_str_make(buf, len, len + 1);
    return true;
}

/* -------------------------------------------------------------------------
 * UTF-8 encode/decode (work on any Array_u8-compatible struct — use macros)
 * Array_u8 is defined by codegen; these macros expand at call site.
 * ------------------------------------------------------------------------- */
#define tsc_encode_utf8(_tsc_str) ({ \
    String _es = (_tsc_str); \
    uint8_t *_ebuf = (uint8_t *)_tsc_xmalloc(_es.length); \
    memcpy(_ebuf, _es.data, _es.length); \
    (Array_u8){ .data = _ebuf, .length = _es.length, .capacity = _es.length }; \
})

#define tsc_decode_utf8(_tsc_bytes) ({ \
    size_t _dlen = (_tsc_bytes).length; \
    char *_dbuf = (char *)_tsc_xmalloc(_dlen + 1); \
    memcpy(_dbuf, (_tsc_bytes).data, _dlen); \
    _dbuf[_dlen] = '\0'; \
    _tsc_str_make(_dbuf, _dlen, _dlen + 1); \
})

/* -------------------------------------------------------------------------
 * AbortController / AbortSignal
 * Desktop with C11 atomics: atomic_bool for thread-safety
 * MSVC / Embedded: volatile bool (MSVC defines __STDC_NO_ATOMICS__)
 * ------------------------------------------------------------------------- */
typedef struct {
#if TSC_HAS_C11_ATOMICS
    _Atomic bool aborted;
#else
    volatile bool aborted;
#endif
} TscAbortSignal;

typedef struct {
    TscAbortSignal *signal;
} TscAbortController;

static inline TscAbortController tsc_abort_controller_create(void) {
    TscAbortSignal *sig = (TscAbortSignal *)calloc(1, sizeof(TscAbortSignal));
    return (TscAbortController){ .signal = sig };
}

static inline void tsc_abort_controller_abort(TscAbortController *ctrl) {
#if TSC_HAS_C11_ATOMICS
    atomic_store(&ctrl->signal->aborted, true);
#else
    ctrl->signal->aborted = true;
#endif
}

static inline bool tsc_abort_signal_aborted(TscAbortSignal *sig) {
#if TSC_HAS_C11_ATOMICS
    return atomic_load(&sig->aborted);
#else
    return sig->aborted;
#endif
}

static inline void tsc_abort_controller_free(TscAbortController *ctrl) {
    free(ctrl->signal);
    ctrl->signal = NULL;
}

/* -------------------------------------------------------------------------
 * AsyncMutex — non-blocking mutex for async coordination on event loop
 * Simple boolean lock; in a real event loop the waiter queue would be
 * implemented with callbacks, but for single-threaded async state machines
 * a plain bool is sufficient.
 * ------------------------------------------------------------------------- */
typedef struct {
    bool _locked;
} TscAsyncMutex;

static inline TscAsyncMutex tsc_async_mutex_create(void) {
    return (TscAsyncMutex){ ._locked = false };
}

static inline bool tsc_async_mutex_try_lock(TscAsyncMutex *m) {
    if (m->_locked) return false;
    m->_locked = true;
    return true;
}

static inline void tsc_async_mutex_unlock(TscAsyncMutex *m) {
    m->_locked = false;
}

static inline bool tsc_async_mutex_is_locked(TscAsyncMutex *m) {
    return m->_locked;
}

/* -------------------------------------------------------------------------
 * Thread runtime — tsc_thread_t, tsc_thread_spawn, tsc_thread_join
 * Uses Win32 threads on Windows, pthreads elsewhere.
 * ------------------------------------------------------------------------- */
#ifndef TSC_EMBEDDED
#ifdef _WIN32
/* <windows.h> already included at top of file */
typedef struct { HANDLE _h; void *(*_fn)(void *); void *_arg; } _TscThread;
typedef _TscThread *tsc_thread_t;
static DWORD WINAPI _tsc_thread_trampoline(LPVOID arg) {
    _TscThread *t = (_TscThread *)arg;
    t->_fn(t->_arg);
    return 0;
}
static inline tsc_thread_t tsc_thread_spawn(void *(*fn)(void *), void *arg) {
    _TscThread *t = (_TscThread *)_tsc_xmalloc(sizeof(_TscThread));
    t->_fn = fn; t->_arg = arg;
    t->_h = CreateThread(NULL, 0, _tsc_thread_trampoline, t, 0, NULL);
    return t;
}
static inline void tsc_thread_join(tsc_thread_t t) {
    WaitForSingleObject(t->_h, INFINITE);
    CloseHandle(t->_h);
    free(t);
}
static inline bool tsc_thread_done(tsc_thread_t t) {
    return WaitForSingleObject(t->_h, 0) == WAIT_OBJECT_0;
}
#else
#include <pthread.h>
typedef pthread_t tsc_thread_t;
static inline tsc_thread_t tsc_thread_spawn(void *(*fn)(void *), void *arg) {
    pthread_t t;
    pthread_create(&t, NULL, fn, arg);
    return t;
}
static inline void tsc_thread_join(tsc_thread_t t) {
    pthread_join(t, NULL);
}
static inline bool tsc_thread_done(tsc_thread_t t) {
    /* Non-blocking join attempt — a glibc extension (musl has none: fall
     * back to "not done"). The prototype is re-declared because _POSIX_C_SOURCE
     * hides it in strict -std=c11, leaving an implicit-declaration warning. */
#if defined(__GLIBC__)
#ifndef __USE_GNU
    extern int pthread_tryjoin_np(pthread_t, void **);
#endif
    return pthread_tryjoin_np(t, NULL) == 0;
#else
    (void)t; return false;
#endif
}
#endif
#endif /* TSC_EMBEDDED */

/* -------------------------------------------------------------------------
 * Key events (#330, PLAN-IO ch. 6) - canonical KeyEvent/KeyCode types,
 * universal across targets. `code` is a layout-independent USB HID Usage ID
 * (HID Usage Tables, Keyboard/Keypad page 0x07), so the same constant works
 * on desktop terminals, AVR matrix keyboards and retro gamepads. `key` is the
 * layout-produced character, '\0' when the key is non-printable. `mods` is a
 * bitmask: TSC_MOD_CTRL 1, TSC_MOD_SHIFT 2, TSC_MOD_ALT 4, TSC_MOD_GUI 8.
 * ------------------------------------------------------------------------- */
#ifndef TSC_KEYEVENT_DEFINED
#define TSC_KEYEVENT_DEFINED
typedef struct {
    uint16_t code; /* KeyCode_* (HID Usage ID) */
    char     key;  /* printable char by layout; '\0' if none */
    uint8_t  mods; /* TSC_MOD_* bitmask */
    bool     down; /* true = pressed, false = released */
} KeyEvent;
#endif

#define TSC_MOD_CTRL   1u
#define TSC_MOD_SHIFT  2u
#define TSC_MOD_ALT    4u
#define TSC_MOD_GUI    8u

typedef enum {
    KeyCode_None            = 0,
    KeyCode_KeyA            = 4,
    KeyCode_KeyB            = 5,
    KeyCode_KeyC            = 6,
    KeyCode_KeyD            = 7,
    KeyCode_KeyE            = 8,
    KeyCode_KeyF            = 9,
    KeyCode_KeyG            = 10,
    KeyCode_KeyH            = 11,
    KeyCode_KeyI            = 12,
    KeyCode_KeyJ            = 13,
    KeyCode_KeyK            = 14,
    KeyCode_KeyL            = 15,
    KeyCode_KeyM            = 16,
    KeyCode_KeyN            = 17,
    KeyCode_KeyO            = 18,
    KeyCode_KeyP            = 19,
    KeyCode_KeyQ            = 20,
    KeyCode_KeyR            = 21,
    KeyCode_KeyS            = 22,
    KeyCode_KeyT            = 23,
    KeyCode_KeyU            = 24,
    KeyCode_KeyV            = 25,
    KeyCode_KeyW            = 26,
    KeyCode_KeyX            = 27,
    KeyCode_KeyY            = 28,
    KeyCode_KeyZ            = 29,
    KeyCode_Digit1          = 30,
    KeyCode_Digit2          = 31,
    KeyCode_Digit3          = 32,
    KeyCode_Digit4          = 33,
    KeyCode_Digit5          = 34,
    KeyCode_Digit6          = 35,
    KeyCode_Digit7          = 36,
    KeyCode_Digit8          = 37,
    KeyCode_Digit9          = 38,
    KeyCode_Digit0          = 39,
    KeyCode_Enter           = 40,
    KeyCode_Escape          = 41,
    KeyCode_Backspace       = 42,
    KeyCode_Tab             = 43,
    KeyCode_Space           = 44,
    KeyCode_Minus           = 45,
    KeyCode_Equal           = 46,
    KeyCode_BracketLeft     = 47,
    KeyCode_BracketRight    = 48,
    KeyCode_Backslash       = 49,
    KeyCode_Semicolon       = 51,
    KeyCode_Quote           = 52,
    KeyCode_Backquote       = 53,
    KeyCode_Comma           = 54,
    KeyCode_Period          = 55,
    KeyCode_Slash           = 56,
    KeyCode_CapsLock        = 57,
    KeyCode_F1              = 58,
    KeyCode_F2              = 59,
    KeyCode_F3              = 60,
    KeyCode_F4              = 61,
    KeyCode_F5              = 62,
    KeyCode_F6              = 63,
    KeyCode_F7              = 64,
    KeyCode_F8              = 65,
    KeyCode_F9              = 66,
    KeyCode_F10             = 67,
    KeyCode_F11             = 68,
    KeyCode_F12             = 69,
    KeyCode_PrintScreen     = 70,
    KeyCode_ScrollLock      = 71,
    KeyCode_Pause           = 72,
    KeyCode_Insert          = 73,
    KeyCode_Home            = 74,
    KeyCode_PageUp          = 75,
    KeyCode_Delete          = 76,
    KeyCode_End             = 77,
    KeyCode_PageDown        = 78,
    KeyCode_ArrowRight      = 79,
    KeyCode_ArrowLeft       = 80,
    KeyCode_ArrowDown       = 81,
    KeyCode_ArrowUp         = 82,
    KeyCode_NumLock         = 83,
    KeyCode_NumpadMultiply  = 84,
    KeyCode_NumpadSubtract  = 85,
    KeyCode_NumpadAdd       = 86,
    KeyCode_NumpadEnter     = 87,
    KeyCode_Numpad1         = 88,
    KeyCode_Numpad2         = 89,
    KeyCode_Numpad3         = 90,
    KeyCode_Numpad4         = 91,
    KeyCode_Numpad5         = 92,
    KeyCode_Numpad6         = 93,
    KeyCode_Numpad7         = 94,
    KeyCode_Numpad8         = 95,
    KeyCode_Numpad9         = 96,
    KeyCode_Numpad0         = 97,
    KeyCode_NumpadDecimal   = 98,
    KeyCode_Application     = 100,
    KeyCode_F13             = 104,
    KeyCode_F14             = 105,
    KeyCode_F15             = 106,
    KeyCode_F16             = 107,
    KeyCode_F17             = 108,
    KeyCode_F18             = 109,
    KeyCode_F19             = 110,
    KeyCode_F20             = 111,
    KeyCode_F21             = 112,
    KeyCode_F22             = 113,
    KeyCode_F23             = 114,
    KeyCode_F24             = 115,
    KeyCode_LeftCtrl        = 224,
    KeyCode_LeftShift       = 225,
    KeyCode_LeftAlt         = 226,
    KeyCode_LeftGui         = 227,
    KeyCode_RightCtrl       = 228,
    KeyCode_RightShift      = 229,
    KeyCode_RightAlt        = 230,
    KeyCode_RightGui        = 231
} KeyCode;

/* -------------------------------------------------------------------------
 * Channel runtime - bounded SPSC ring buffer, single-threaded tests only.
 * For multi-threaded use, add mutex guards around send/receive.
 * ------------------------------------------------------------------------- */
/* TSC_CHANNEL_BODY(T, TNAME): channel type + all heap-free operations.
 * The backing array hangs off _data: desktop tsc_channel_create_TNAME
 * mallocs it; embedded code passes static storage to tsc_channel_init_TNAME. */
#define TSC_CHANNEL_BODY(T, TNAME) \
typedef struct { \
    T      *_data; \
    size_t  _cap; \
    size_t  _len; \
    size_t  _head; \
    bool    _closed; \
} TscChannel_##TNAME; \
\
static inline TscChannel_##TNAME *tsc_channel_init_##TNAME(TscChannel_##TNAME *ch, T *data, size_t cap) { \
    ch->_data   = data; \
    ch->_cap    = cap; \
    ch->_len    = 0; \
    ch->_head   = 0; \
    ch->_closed = false; \
    return ch; \
} \
static inline bool tsc_channel_try_send_##TNAME(TscChannel_##TNAME *ch, T val) { \
    if (!ch || ch->_closed || ch->_len >= ch->_cap) return false; \
    size_t idx = (ch->_head + ch->_len) % ch->_cap; \
    ch->_data[idx] = val; \
    ch->_len++; \
    return true; \
} \
static inline void tsc_channel_send_##TNAME(TscChannel_##TNAME *ch, T val) { \
    while (!tsc_channel_try_send_##TNAME(ch, val)) {} \
} \
static inline T tsc_channel_receive_##TNAME(TscChannel_##TNAME *ch) { \
    while (!ch || ch->_len == 0) {} \
    T _v_ = ch->_data[ch->_head]; \
    ch->_head = (ch->_head + 1) % ch->_cap; \
    ch->_len--; \
    return _v_; \
} \
/* pop used by try_receive paths (runtime macros + generated functions) */ \
static inline void _tsc_ch_pop_##TNAME(TscChannel_##TNAME *ch, T *out) { \
    *out = ch->_data[ch->_head]; \
    ch->_head = (ch->_head + 1) % ch->_cap; \
    ch->_len--; \
} \
static inline void tsc_channel_close_##TNAME(TscChannel_##TNAME *ch) { \
    if (ch) ch->_closed = true; \
} \
static inline bool tsc_channel_is_empty_##TNAME(TscChannel_##TNAME *ch) { \
    return !ch || ch->_len == 0; \
} \
static inline bool tsc_channel_is_full_##TNAME(TscChannel_##TNAME *ch) { \
    return ch && ch->_len >= ch->_cap; \
} \
static inline size_t tsc_channel_length_##TNAME(TscChannel_##TNAME *ch) { \
    return ch ? ch->_len : 0; \
} \
static inline size_t tsc_channel_capacity_##TNAME(TscChannel_##TNAME *ch) { \
    return ch ? ch->_cap : 0; \
}

#ifndef TSC_EMBEDDED
/* Heap-backed create/release for one channel type. */
#define TSC_CHANNEL_HEAP_OPS(T, TNAME) \
static inline TscChannel_##TNAME *tsc_channel_create_##TNAME(size_t cap) { \
    TscChannel_##TNAME *ch = (TscChannel_##TNAME *)_tsc_xmalloc(sizeof(TscChannel_##TNAME)); \
    return tsc_channel_init_##TNAME(ch, (T *)_tsc_xmalloc(cap * sizeof(T)), cap); \
} \
static inline void tsc_channel_release_##TNAME(TscChannel_##TNAME *ch) { \
    if (!ch) return; \
    free(ch->_data); \
    free(ch); \
}
/* TSC_CHANNEL_DEF(T, TNAME): full heap-backed channel, for generated code.
 * NB: T must not be a macro (macro arguments used without ## get expanded,
 * so `bool` would expand to `_Bool` mid-body). Element types emitted by the
 * compiler (structs, uint8_t, ...) are typedefs/keywords and are safe. */
#define TSC_CHANNEL_DEF(T, TNAME) \
TSC_CHANNEL_BODY(T, TNAME) \
TSC_CHANNEL_HEAP_OPS(T, TNAME)
#else
/* Embedded channels: no heap. Generated code provides static storage and
 * calls tsc_channel_init_TNAME; create/release are absent on purpose -
 * referencing them must be a compile error, not a silent malloc. */
#define TSC_CHANNEL_DEF(T, TNAME) TSC_CHANNEL_BODY(T, TNAME)
#endif

/* tsc_channel_try_receive_TNAME: must be a macro so opt_TNAME is resolved at call site.
 * GCC statement-expression; heap-free and ISR-safe - available on all targets. */
#define tsc_channel_try_receive_i32(ch) ({ \
    TscChannel_i32 *_c_ = (ch); \
    opt_i32 _r_ = {false, 0}; \
    if (_c_ && _c_->_len > 0) { _tsc_ch_pop_i32(_c_, &_r_.value); _r_.has_value = true; } \
    _r_; \
})
#define tsc_channel_try_receive_i64(ch) ({ \
    TscChannel_i64 *_c_ = (ch); \
    opt_i64 _r_ = {false, 0}; \
    if (_c_ && _c_->_len > 0) { _tsc_ch_pop_i64(_c_, &_r_.value); _r_.has_value = true; } \
    _r_; \
})
#define tsc_channel_try_receive_f64(ch) ({ \
    TscChannel_f64 *_c_ = (ch); \
    opt_f64 _r_ = {false, 0}; \
    if (_c_ && _c_->_len > 0) { _tsc_ch_pop_f64(_c_, &_r_.value); _r_.has_value = true; } \
    _r_; \
})
#define tsc_channel_try_receive_bool(ch) ({ \
    TscChannel_bool *_c_ = (ch); \
    opt_bool _r_ = {false, false}; \
    if (_c_ && _c_->_len > 0) { _tsc_ch_pop_bool(_c_, &_r_.value); _r_.has_value = true; } \
    _r_; \
})

/* Instantiate structs + non-try functions for common types.
 * Direct BODY/HEAP_OPS calls (not the DEF composer): a macro-name element
 * type like `bool` expands to `_Bool` when passed through a macro parameter
 * used without ##, which would desynchronize the generated identifiers
 * (TscChannel__Bool vs TscChannel_bool). Direct calls with ##-only TNAME
 * keep the names stable. */
TSC_CHANNEL_BODY(int32_t, i32)
TSC_CHANNEL_BODY(int64_t, i64)
TSC_CHANNEL_BODY(double,  f64)
TSC_CHANNEL_BODY(_Bool,   bool)
/* KeyEvent is canonical too (#330): the event layer is a first-class citizen
 * on every target (desktop ANSI decode, AVR ISR drivers, retro gamepads),
 * so its channel is instantiated here like the scalars. Same pattern as i32:
 * opt_KeyEvent is emitted by codegen at the call site, try_receive is a
 * macro (GCC statement-expression) resolving opt_KeyEvent at the call site.
 * Desktop std/keys.h builds its static channel on top of this type. */
TSC_CHANNEL_BODY(KeyEvent, KeyEvent)
#ifndef TSC_EMBEDDED
TSC_CHANNEL_HEAP_OPS(int32_t, i32)
TSC_CHANNEL_HEAP_OPS(int64_t, i64)
TSC_CHANNEL_HEAP_OPS(double,  f64)
TSC_CHANNEL_HEAP_OPS(_Bool,   bool)
TSC_CHANNEL_HEAP_OPS(KeyEvent, KeyEvent)
#endif

#define tsc_channel_try_receive_KeyEvent(ch) ({ \
    TscChannel_KeyEvent *_c_ = (ch); \
    opt_KeyEvent _r_ = {false, {0, '\0', 0, false}}; \
    if (_c_ && _c_->_len > 0) { _tsc_ch_pop_KeyEvent(_c_, &_r_.value); _r_.has_value = true; } \
    _r_; \
})

/* EventReader<T> (#330, PLAN-IO 6.3): a thin wrapper over the existing SPSC
 * Channel<T>. poll() is literally tryReceive(); whoever fills the channel -
 * an ISR (keyboard, UART RX), a timer (gamepad scan) or a thread (desktop) -
 * is outside the reader. Not a new mechanism. */
typedef struct { TscChannel_KeyEvent *_inner; } EventReader_KeyEvent;

static inline bool tsc_event_available_KeyEvent(EventReader_KeyEvent *er) {
    return er && er->_inner && !tsc_channel_is_empty_KeyEvent(er->_inner);
}
/* No NULL guard: an EventReader only exists as a value returned by whoever
 * fills the channel, so &reader is always a real object (a `p ? q : 0`
 * ternary on an address trips -Waddress at every call site). */
#define tsc_event_poll_KeyEvent(er) tsc_channel_try_receive_KeyEvent((er)->_inner)

/* -------------------------------------------------------------------------
 * Async event loop — simple synchronous stub for desktop targets
 * ------------------------------------------------------------------------- */
#ifndef TSC_EMBEDDED

typedef void (*_TscPollFn)(void *);

/* Drive a poll function (wrapping a state struct) to completion. */
#define tsc_event_loop_run(poll_fn) do { \
    struct { int32_t _state; int _result; bool _done; } _sm = {0}; \
    while (!_sm._done) (poll_fn)(&_sm); \
} while (0)

/* Timer stubs: synchronous — callbacks fire immediately, intervals fire once */
typedef int32_t _TscTimerId;

static inline _TscTimerId tsc_set_timeout(void (*fn)(void), int32_t ms) {
    (void)ms;
    fn();
    return 0;
}

static inline _TscTimerId tsc_set_interval(void (*fn)(void), int32_t ms) {
    (void)ms;
    fn();
    return 0;
}

static inline void tsc_clear_timeout(_TscTimerId id) { (void)id; }
static inline void tsc_clear_interval(_TscTimerId id) { (void)id; }

/* Sleep awaitable — real wall-clock timing (#398 Ш1). The awaitable
 * records its start time; the poll contract depends on the scheduler:
 *   cooperative (default): block out the remaining delay, then mark done —
 *     the single driving loop has nothing else to do while waiting;
 *   TSC_SCHEDULER_LIBUV: non-blocking elapsed check — the uv idle handle
 *     re-polls, so other loop work keeps running between checks.
 * Platforms with no clock (TSC_NO_POSIX and not _WIN32) keep the historical
 * immediate-done stub: tsc_performance_now() is a constant 0.0 there. */
typedef struct {
    bool _done;
    int32_t _ms;
    double _t0;
} TscSleepAwaitable;

static inline TscSleepAwaitable tsc_sleep_awaitable(int32_t ms) {
    return (TscSleepAwaitable){ ._done = false, ._ms = ms, ._t0 = tsc_performance_now() };
}

#ifdef TSC_SCHEDULER_LIBUV
static inline void tsc_sleep_poll(TscSleepAwaitable *self) {
    if (tsc_performance_now() - self->_t0 >= (double)self->_ms) self->_done = true;
}
#elif defined(_WIN32) || !defined(TSC_NO_POSIX)
static inline void _tsc_sleep_block(double ms) {
    if (ms <= 0.0) return;
#ifdef _WIN32
    Sleep((DWORD)(ms + 0.999)); /* round up: never under-sleep */
#else
    const double s = ms / 1000.0;
    struct timespec ts = { (time_t)s, (long)((s - (double)(time_t)s) * 1.0e6) };
    nanosleep(&ts, NULL);
#endif
}
static inline void tsc_sleep_poll(TscSleepAwaitable *self) {
    _tsc_sleep_block((double)self->_ms - (tsc_performance_now() - self->_t0));
    self->_done = true;
}
#else /* no clock available: immediate-done stub (documented degradation) */
static inline void tsc_sleep_poll(TscSleepAwaitable *self) {
    self->_done = true;
}
#endif

#endif /* TSC_EMBEDDED */

/* -------------------------------------------------------------------------
 * TSC_RUN_ASYNC — drive async main state machine to completion.
 * Default (cooperative): busy spin.  With TSC_SCHEDULER_LIBUV: uv_idle_t.
 * ------------------------------------------------------------------------- */
#ifndef TSC_EMBEDDED

#ifdef TSC_SCHEDULER_LIBUV
#include <uv.h>

typedef struct { void *_sm; void (*_poll)(void *); bool *_done; } _TscUvCtx;

static void _tsc_uv_idle_cb(uv_idle_t *h) {
    _TscUvCtx *c = (_TscUvCtx *)h->data;
    c->_poll(c->_sm);
    if (*c->_done) { uv_idle_stop(h); uv_stop(h->loop); }
}

#define TSC_RUN_ASYNC(state_t, poll_fn, sm_ptr) do {                          \
    uv_loop_t *_loop = uv_default_loop();                                     \
    uv_idle_t _idle_h;                                                        \
    _TscUvCtx _ctx = {                                                        \
        (sm_ptr), (void (*)(void *))(poll_fn), &(sm_ptr)->_done };            \
    uv_idle_init(_loop, &_idle_h);                                            \
    _idle_h.data = &_ctx;                                                     \
    uv_idle_start(&_idle_h, _tsc_uv_idle_cb);                                \
    uv_run(_loop, UV_RUN_DEFAULT);                                            \
    uv_loop_close(_loop);                                                     \
} while (0)

#else /* cooperative */

#define TSC_RUN_ASYNC(state_t, poll_fn, sm_ptr) \
    do { while (!(sm_ptr)->_done) { (poll_fn)(sm_ptr); } } while (0)

#endif /* TSC_SCHEDULER_LIBUV */

#endif /* TSC_EMBEDDED */

/* -------------------------------------------------------------------------
 * Console streams: tsc_out / tsc_err family + global Writer sinks
 * (PLAN-IO.md L2, phase 1; issue #324, epic #323)
 *
 * Typed helpers write through two global Writer pointers. Defaults per
 * compile-time profile:
 *   desktop & everything else: FILE* stdout/stderr (lazy init: stdout is
 *     not a constant expression on msvc/mingw)
 *   TSC_CONSOLE_UART + __AVR__: hardware UART (out and err share the
 *     single UART; same newline translation as _tsc_uart_putchar)
 * Retarget at runtime: tsc_console_bind(&w) / tsc_console_bind_err(&w);
 * NULL restores the profile default.
 * The codegen fallback emission of Writer (stdlib std/io) uses the same
 * TSC_WRITER_DEFINED guard, so custom runtimeHeader builds still compile.
 * ------------------------------------------------------------------------- */
#ifndef TSC_WRITER_DEFINED
#define TSC_WRITER_DEFINED
typedef struct {
    size_t (*write)(void *self, const uint8_t *buf, size_t len);
} Writer_vtable;
typedef struct { void *self; const Writer_vtable *vtable; } Writer;
#endif

/* Reader side of the L0 byte-stream pair (PLAN-IO.md phase 4, issue #327).
 * Canonical home mirrors Writer: runtime.h owns it, the codegen fallback for
 * std/io uses the same TSC_READER_DEFINED guard, so custom runtimeHeader
 * builds still compile. */
#ifndef TSC_READER_DEFINED
#define TSC_READER_DEFINED
typedef struct {
    size_t (*read)(void *self, uint8_t *buf, size_t len);
} Reader_vtable;
typedef struct { void *self; const Reader_vtable *vtable; } Reader;
#endif

/* --- manual integer -> decimal (no printf dependency, INT*_MIN safe) --- */
static inline size_t _tsc_fmt_u32(char *buf, uint32_t v) {
    char tmp[10];
    size_t n = 0;
    do { tmp[n++] = (char)('0' + (v % 10u)); v /= 10u; } while (v != 0);
    for (size_t i = 0; i < n; i++) buf[i] = tmp[n - 1 - i];
    buf[n] = '\0';
    return n;
}
static inline size_t _tsc_fmt_i32(char *buf, int32_t v) {
    /* Negate via unsigned accumulation: -(v+1)+1 avoids INT32_MIN UB */
    uint32_t uv = (v < 0) ? (uint32_t)(-(v + 1)) + 1u : (uint32_t)v;
    if (v < 0) { buf[0] = '-'; return _tsc_fmt_u32(buf + 1, uv) + 1; }
    return _tsc_fmt_u32(buf, uv);
}
static inline size_t _tsc_fmt_u64(char *buf, uint64_t v) {
    char tmp[20];
    size_t n = 0;
    do { tmp[n++] = (char)('0' + (v % 10u)); v /= 10u; } while (v != 0);
    for (size_t i = 0; i < n; i++) buf[i] = tmp[n - 1 - i];
    buf[n] = '\0';
    return n;
}
static inline size_t _tsc_fmt_i64(char *buf, int64_t v) {
    uint64_t uv = (v < 0) ? (uint64_t)(-(v + 1)) + 1 : (uint64_t)v;
    if (v < 0) { buf[0] = '-'; return _tsc_fmt_u64(buf + 1, uv) + 1; }
    return _tsc_fmt_u64(buf, uv);
}

/* --- 16-bit integer -> decimal (#380): bits<32 targets print i8/i16/u8/u16
 * (and number→i16 defaults) at the value's own width — the div/mod stay
 * 16-bit instead of pulling 32-bit software division into the binary.
 * Output is byte-identical to the 32-bit formatters over the shared range. */
static inline size_t _tsc_fmt_u16(char *buf, uint16_t v) {
    char tmp[5];
    size_t n = 0;
    do { tmp[n++] = (char)('0' + (v % 10u)); v /= 10u; } while (v != 0);
    for (size_t i = 0; i < n; i++) buf[i] = tmp[n - 1 - i];
    buf[n] = '\0';
    return n;
}
static inline size_t _tsc_fmt_i16(char *buf, int16_t v) {
    /* Negate via unsigned accumulation: -(v+1)+1 avoids INT16_MIN UB */
    uint16_t uv = (v < 0) ? (uint16_t)(-(v + 1)) + 1u : (uint16_t)v;
    if (v < 0) { buf[0] = '-'; return _tsc_fmt_u16(buf + 1, uv) + 1; }
    return _tsc_fmt_u16(buf, uv);
}

/* Fixed 3-decimals milliseconds — the printf-free replacement of
 * fprintf("%.3f") in runtime diagnostics (timers, #326). Timings only:
 * values >= 1e16 ms saturate to "inf" instead of printf's full expansion,
 * -0.0 prints as "0.000"; both are unreachable for elapsed time. */
static inline size_t _tsc_fmt_ms3(char *buf, double v) {
    if (v != v) { buf[0] = 'n'; buf[1] = 'a'; buf[2] = 'n'; buf[3] = '\0'; return 3; }
    if (!(v > -1.0e16 && v < 1.0e16)) {
        size_t n = 0;
        if (v < 0) { buf[n++] = '-'; v = -v; }
        buf[n++] = 'i'; buf[n++] = 'n'; buf[n++] = 'f'; buf[n] = '\0';
        return n;
    }
    size_t pos = 0;
    if (v < 0) { buf[pos++] = '-'; v = -v; }
    uint64_t mili = (uint64_t)(v * 1000.0 + 0.5);
    uint64_t whole = mili / 1000u, frac = mili % 1000u;
    pos += _tsc_fmt_u64(buf + pos, whole);
    buf[pos++] = '.';
    buf[pos++] = (char)('0' + (frac / 100) % 10);
    buf[pos++] = (char)('0' + (frac / 10) % 10);
    buf[pos++] = (char)('0' + frac % 10);
    buf[pos] = '\0';
    return pos;
}

/* --- default writers + global sinks --- */
#if defined(TSC_CONSOLE_UART) && defined(__AVR__)
static size_t _tsc_uart_write(void *self, const uint8_t *buf, size_t len) {
    (void)self;
    for (size_t i = 0; i < len; i++) {
        uint8_t c = buf[i];
        if (c == (uint8_t)'\n') {
            while (!(UCSR0A & (1 << UDRE0))) {}
            UDR0 = (uint8_t)'\r';
        }
        while (!(UCSR0A & (1 << UDRE0))) {}
        UDR0 = c;
    }
    return len;
}
static const Writer_vtable _tsc_uart_wvtable = { _tsc_uart_write };
static const Writer _tsc_uart_writer = { NULL, &_tsc_uart_wvtable };
static const Writer *tsc_console_out = &_tsc_uart_writer;
static const Writer *tsc_console_err = &_tsc_uart_writer;
#define _tsc_console_streams_lazy() ((void)0)
#elif defined(TSC_CONSOLE_UART) && (defined(__arm__) || defined(__thumb__))
/* arm + console_uart (#326): the profile is MCU-agnostic (no UART register
 * map), so the debug-channel transport is semihosting — SYS_WRITE through
 * BKPT 0xAB, served by QEMU (-semihosting) and debug probes (OpenOCD, J-Link).
 * On a standalone board the BKPT halts the core: production firmware binds
 * its own UART Writer via tsc_console_bind. No init needed. */
static size_t _tsc_semihost_write(void *self, const uint8_t *buf, size_t len) {
    (void)self;
    struct { const char *p; unsigned long len; } blk = { (const char *)buf, (unsigned long)len };
    register unsigned long r0 __asm__("r0") = 0x05; /* SYS_WRITE */
    register unsigned long r1 __asm__("r1") = (unsigned long)&blk;
    __asm__ volatile ("bkpt 0xAB" : "+r"(r0) : "r"(r1) : "memory");
    return len;
}
static const Writer_vtable _tsc_semihost_wvtable = { _tsc_semihost_write };
static const Writer _tsc_semihost_writer = { NULL, &_tsc_semihost_wvtable };
static const Writer *tsc_console_out = &_tsc_semihost_writer;
static const Writer *tsc_console_err = &_tsc_semihost_writer;
#define _tsc_console_streams_lazy() ((void)0)
#elif defined(TSC_GENESIS) && defined(SGDK)
/* genesis + SGDK (#329): console output goes to kprintf — the VDP debug
 * plane SGDK tools can read. Chunks are NUL-terminated because kprintf is
 * not a byte sink; long writes are truncated at the buffer edge. */
#include <genesis.h>
static size_t _tsc_sgdk_write(void *self, const uint8_t *buf, size_t len) {
    (void)self;
    char tmp[128];
    size_t n = len < sizeof(tmp) - 1 ? len : sizeof(tmp) - 1;
    for (size_t i = 0; i < n; i++) tmp[i] = (char)buf[i];
    tmp[n] = '\0';
    kprintf("%s", tmp);
    return len;
}
static const Writer_vtable _tsc_sgdk_wvtable = { _tsc_sgdk_write };
static const Writer _tsc_sgdk_writer = { NULL, &_tsc_sgdk_wvtable };
static const Writer *tsc_console_out = &_tsc_sgdk_writer;
static const Writer *tsc_console_err = &_tsc_sgdk_writer;
#define _tsc_console_streams_lazy() ((void)0)
#elif defined(TSC_SPECTRUM) && defined(Z88DK)
/* spectrum + z88dk (#329): console output through the z88dk stdio, which
 * maps putchar to the ROM RST 10h print routine. */
static size_t _tsc_z88dk_write(void *self, const uint8_t *buf, size_t len) {
    (void)self;
    for (size_t i = 0; i < len; i++) putchar((int)buf[i]);
    return len;
}
static const Writer_vtable _tsc_z88dk_wvtable = { _tsc_z88dk_write };
static const Writer _tsc_z88dk_writer = { NULL, &_tsc_z88dk_wvtable };
static const Writer *tsc_console_out = &_tsc_z88dk_writer;
static const Writer *tsc_console_err = &_tsc_z88dk_writer;
#define _tsc_console_streams_lazy() ((void)0)
#elif defined(TSC_NES) || defined(TSC_GENESIS) || defined(TSC_SPECTRUM)
/* retro default — honest discard (#329, PLAN-IO 7.3): these targets have no
 * stdout; console output is dropped and that is documented spec behavior,
 * not a silent failure. Bind a real Writer (PPU text, LCD, UART) with
 * console.bind()/tsc_console_bind for actual output. */
static size_t _tsc_discard_write(void *self, const uint8_t *buf, size_t len) {
    (void)self; (void)buf;
    return len;
}
static const Writer_vtable _tsc_discard_wvtable = { _tsc_discard_write };
static const Writer _tsc_discard_writer = { NULL, &_tsc_discard_wvtable };
static const Writer *tsc_console_out = &_tsc_discard_writer;
static const Writer *tsc_console_err = &_tsc_discard_writer;
#define _tsc_console_streams_lazy() ((void)0)
#else
static size_t _tsc_file_write(void *self, const uint8_t *buf, size_t len) {
    return fwrite(buf, 1, len, (FILE *)self);
}
static const Writer_vtable _tsc_file_wvtable = { _tsc_file_write };
/* stdout/stderr are not constant expressions on some hosts (msvc, mingw):
 * default writers are zero-initialized and filled in lazily on first use */
static Writer _tsc_stdout_writer;
static Writer _tsc_stderr_writer;
static const Writer *tsc_console_out = NULL;
static const Writer *tsc_console_err = NULL;
static inline void _tsc_console_streams_lazy(void) {
    if (tsc_console_out == NULL) {
        _tsc_stdout_writer.self = (void *)stdout;
        _tsc_stdout_writer.vtable = &_tsc_file_wvtable;
        tsc_console_out = &_tsc_stdout_writer;
    }
    if (tsc_console_err == NULL) {
        _tsc_stderr_writer.self = (void *)stderr;
        _tsc_stderr_writer.vtable = &_tsc_file_wvtable;
        tsc_console_err = &_tsc_stderr_writer;
    }
}
#endif

static inline void _tsc_wout(const void *buf, size_t len) {
    _tsc_console_streams_lazy();
    tsc_console_out->vtable->write(tsc_console_out->self, (const uint8_t *)buf, len);
}
static inline void _tsc_werr(const void *buf, size_t len) {
    _tsc_console_streams_lazy();
    tsc_console_err->vtable->write(tsc_console_err->self, (const uint8_t *)buf, len);
}

/* --- tsc_out_* / tsc_err_* family --- */
static inline void tsc_out_str(const char *s) { _tsc_wout(s, strlen(s)); }
static inline void tsc_out_mem(const uint8_t *buf, size_t len) { _tsc_wout(buf, len); }
static inline void tsc_out_ch(char c) { _tsc_wout(&c, 1); }
static inline void tsc_out_bool(bool b) { _tsc_wout(b ? "true" : "false", (size_t)(b ? 4 : 5)); }
static inline void tsc_out_i32(int32_t v) { char b[12]; _tsc_wout(b, _tsc_fmt_i32(b, v)); }
static inline void tsc_out_u32(uint32_t v) { char b[11]; _tsc_wout(b, _tsc_fmt_u32(b, v)); }
static inline void tsc_out_i16(int16_t v) { char b[7]; _tsc_wout(b, _tsc_fmt_i16(b, v)); }
static inline void tsc_out_u16(uint16_t v) { char b[6]; _tsc_wout(b, _tsc_fmt_u16(b, v)); }
static inline void tsc_out_i64(int64_t v) { char b[22]; _tsc_wout(b, _tsc_fmt_i64(b, v)); }
static inline void tsc_out_u64(uint64_t v) { char b[21]; _tsc_wout(b, _tsc_fmt_u64(b, v)); }
static inline void tsc_out_f64(double v) {
    const char *s = tsc_dtoa(v);
    _tsc_wout(s, strlen(s));
}
static inline void tsc_out_dec(int64_t raw, int32_t scale, int32_t decimals) {
    const char *s = tsc_dec_dtoa(raw, scale, decimals);
    _tsc_wout(s, strlen(s));
}
static inline void tsc_err_str(const char *s) { _tsc_werr(s, strlen(s)); }
static inline void tsc_err_mem(const uint8_t *buf, size_t len) { _tsc_werr(buf, len); }
static inline void tsc_err_ch(char c) { _tsc_werr(&c, 1); }
static inline void tsc_err_bool(bool b) { _tsc_werr(b ? "true" : "false", (size_t)(b ? 4 : 5)); }
static inline void tsc_err_i32(int32_t v) { char b[12]; _tsc_werr(b, _tsc_fmt_i32(b, v)); }
static inline void tsc_err_u32(uint32_t v) { char b[11]; _tsc_werr(b, _tsc_fmt_u32(b, v)); }
static inline void tsc_err_i16(int16_t v) { char b[7]; _tsc_werr(b, _tsc_fmt_i16(b, v)); }
static inline void tsc_err_u16(uint16_t v) { char b[6]; _tsc_werr(b, _tsc_fmt_u16(b, v)); }
static inline void tsc_err_i64(int64_t v) { char b[22]; _tsc_werr(b, _tsc_fmt_i64(b, v)); }
static inline void tsc_err_u64(uint64_t v) { char b[21]; _tsc_werr(b, _tsc_fmt_u64(b, v)); }
static inline void tsc_err_f64(double v) {
    const char *s = tsc_dtoa(v);
    _tsc_werr(s, strlen(s));
}
static inline void tsc_err_dec(int64_t raw, int32_t scale, int32_t decimals) {
    const char *s = tsc_dec_dtoa(raw, scale, decimals);
    _tsc_werr(s, strlen(s));
}

/* --- runtime String values (literals on AVR live in PROGMEM) --- */
#ifdef __AVR__
static inline void _tsc_write_string(const Writer *w, String s) {
    /* AVR String literal: capacity == 0 -> data in PROGMEM.
     * Chunked so a custom Writer gets reasonable write sizes. */
    uint8_t chunk[16];
    size_t n = 0;
    for (size_t i = 0; i < s.length; i++) {
        chunk[n++] = (uint8_t)(s.capacity == 0 ? pgm_read_byte(s.data + i) : (uint8_t)s.data[i]);
        if (n == sizeof(chunk)) { w->vtable->write(w->self, chunk, n); n = 0; }
    }
    if (n > 0) w->vtable->write(w->self, chunk, n);
}
#else
static inline void _tsc_write_string(const Writer *w, String s) {
    w->vtable->write(w->self, (const uint8_t *)s.data, s.length);
}
#endif
static inline void tsc_out_string(String s) { _tsc_console_streams_lazy(); _tsc_write_string(tsc_console_out, s); }
static inline void tsc_err_string(String s) { _tsc_console_streams_lazy(); _tsc_write_string(tsc_console_err, s); }

/* Retarget console sinks; NULL restores the profile default */
#if defined(TSC_CONSOLE_UART) && defined(__AVR__)
static inline void tsc_console_bind(const Writer *w) { tsc_console_out = (w != NULL) ? w : &_tsc_uart_writer; }
static inline void tsc_console_bind_err(const Writer *w) { tsc_console_err = (w != NULL) ? w : &_tsc_uart_writer; }
#elif defined(TSC_CONSOLE_UART) && (defined(__arm__) || defined(__thumb__))
static inline void tsc_console_bind(const Writer *w) { tsc_console_out = (w != NULL) ? w : &_tsc_semihost_writer; }
static inline void tsc_console_bind_err(const Writer *w) { tsc_console_err = (w != NULL) ? w : &_tsc_semihost_writer; }
#else
/* NULL re-triggers lazy default init */
static inline void tsc_console_bind(const Writer *w) { tsc_console_out = w; }
static inline void tsc_console_bind_err(const Writer *w) { tsc_console_err = w; }
#endif

/* --- console diagnostics: timers, trace, panic paths (#326) --- */
/* All runtime-internal stderr emission flows through the tsc_err_* family,
 * so a bound err Writer captures it byte-identically and no printf variant
 * is linked in unless user code calls printf directly. */
#define _TSC_CONSOLE_TIMERS_CAP 16
typedef struct {
    String _label;
    double _start;
} _TscTimer;
static _TscTimer _tsc_timers[_TSC_CONSOLE_TIMERS_CAP];
static int _tsc_timer_count = 0;
static inline void tsc_console_time(String label) {
    double ts = tsc_performance_now();
    for (int _i = 0; _i < _tsc_timer_count; _i++) {
        if (_tsc_str_eq(_tsc_timers[_i]._label, label))
            return;
    }
    if (_tsc_timer_count < _TSC_CONSOLE_TIMERS_CAP) {
        _tsc_timers[_tsc_timer_count]._label = label;
        _tsc_timers[_tsc_timer_count]._start = ts;
        _tsc_timer_count++;
    }
}
/* "<label>: <ms-with-3-decimals>ms\n" — _tsc_fmt_ms3 replaces "%.3f" */
static inline void _tsc_console_report_ms(String label, double _ms) {
    char b[32];
    tsc_err_string(label);
    tsc_err_str(": ");
    tsc_err_mem((const uint8_t *)b, _tsc_fmt_ms3(b, _ms));
    tsc_err_str("ms\n");
}
static inline void tsc_console_time_end(String label) {
    double _end = tsc_performance_now();
    for (int _i = 0; _i < _tsc_timer_count; _i++) {
        if (_tsc_str_eq(_tsc_timers[_i]._label, label)) {
            double _ms = _end - _tsc_timers[_i]._start;
            _tsc_console_report_ms(label, _ms);
            _tsc_timers[_i] = _tsc_timers[--_tsc_timer_count];
            return;
        }
    }
}
static inline void tsc_console_time_log(String label) {
    double _now = tsc_performance_now();
    for (int _i = 0; _i < _tsc_timer_count; _i++) {
        if (_tsc_str_eq(_tsc_timers[_i]._label, label)) {
            double _ms = _now - _tsc_timers[_i]._start;
            _tsc_console_report_ms(label, _ms);
            return;
        }
    }
}
static inline void tsc_console_trace(String msg) {
    tsc_err_str("Trace: ");
    tsc_err_string(msg);
    tsc_err_ch('\n');
}

/* cc65 does not support _Noreturn; guard for NES target */
#ifdef TSC_NES
#define _Noreturn
#endif

/* tsc_throw — used for 'throw new Error(msg)' in non-throws functions (E411) */
_Noreturn static inline void tsc_throw(const char *code, String msg) {
    tsc_err_str("panic[");
    tsc_err_str(code);
    tsc_err_str("]: ");
    tsc_err_string(msg);
    tsc_err_ch('\n');
    exit(1);
}

#ifndef _tsc_on_panic
#define _tsc_on_panic(msg) (tsc_err_str("panic"), tsc_err_str(msg), tsc_err_ch('\n'), abort())
#endif

/* tsc_panic — used for '!' unwrap failure in non-throws context (E409) */
_Noreturn static inline void tsc_panic(const char *code, String msg) {
    tsc_err_str("panic[");
    tsc_err_str(code);
    tsc_err_str("]: ");
    tsc_err_string(msg);
    tsc_err_ch('\n');
    exit(1);
}
