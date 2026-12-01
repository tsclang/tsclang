/* std/io.h — TSClang std/io: process.std* as real Reader/Writer byte streams
 * (PLAN-IO.md phase 4, issue #327). Previously these were thin fd wrappers
 * (TscReader/TscWriter) disjoint from the vtable Reader/Writer — the split
 * world meant console.bind(process.stdout) or f(r: Reader) with process.stdin
 * could not compile.
 *
 * Transports mirror the console transports of #326, but RAW — no newline
 * translation here, that is an L2 console feature:
 *   default:                                     POSIX/Win32 fds 0/1/2
 *   TSC_CONSOLE_UART + __AVR__:                  USART0
 *   TSC_CONSOLE_UART + (__arm__ || __thumb__):   semihosting SYS_WRITE/SYS_READC
 */
#pragma once
#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>

/* L0 stream pair — canonical in runtime.h; the guarded fallbacks below keep
 * this header self-sufficient for custom runtimeHeader builds. */
#ifndef TSC_READER_DEFINED
#define TSC_READER_DEFINED
typedef struct { size_t (*read)(void *self, uint8_t *buf, size_t len); } Reader_vtable;
typedef struct { void *self; const Reader_vtable *vtable; } Reader;
#endif
#ifndef TSC_WRITER_DEFINED
#define TSC_WRITER_DEFINED
typedef struct { size_t (*write)(void *self, const uint8_t *buf, size_t len); } Writer_vtable;
typedef struct { void *self; const Writer_vtable *vtable; } Writer;
#endif

/* Awaitables carry their own progress state: init never performs I/O, each
 * poll moves exactly one vtable call (a read or a write chunk) and flips
 * _done when the transfer is complete (PLAN-IO phase 8, issue #331).
 * Note: a poll still BLOCKS until data is available on blocking transports
 * (desktop fds, AVR UART) — cooperative between chunks, not poll-select. */
typedef struct {
    bool _done;
    Reader _r; Writer _w;
    size_t _off, _pending;          /* unwritten window in _tmp */
#ifdef __AVR__
    uint8_t _tmp[64];               /* AVR stack/RAM budget — keep chunks small */
#else
    uint8_t _tmp[4096];
#endif
} TscPipeAwaitable;
typedef struct {
    bool _done; Array_u8 _result;   /* grows x2 while polling */
    Reader _r;
} TscReadAllAwaitable;
typedef struct {
    bool _done;
    Writer _w; const uint8_t *_buf; size_t _len, _pos;
} TscWriteAllAwaitable;
typedef struct {
    bool _done; String _result; bool _eof;   /* _eof: EOF before any byte */
    Reader _r; char *_acc; size_t _cap, _len;
} TscReadLineAwaitable;
typedef struct {
    bool _done;
    Writer _w; String _s; size_t _pos;
} TscWriteStrAwaitable;

/* readLine result contract: string | null — null when the reader hit EOF
 * before any byte (#331 step B). Same has_value/value layout as opt_T in
 * runtime.h; the guard lets net.h share the type when io.h was not included. */
#ifndef TSC_OPT_STRING_DEFINED
#define TSC_OPT_STRING_DEFINED
typedef struct { bool has_value; String value; } opt_String;
#endif

/* -------------------------------------------------------------------------
 * Transport adapters
 * ------------------------------------------------------------------------- */
#if defined(TSC_CONSOLE_UART) && defined(__AVR__)
#  include <avr/io.h>
#  include <avr/pgmspace.h>

/* USART0 — same hardware as the console transport (#326) and serialWrite,
 * without the \n -> \r\n translation: process.std* is a raw L0 stream. */
static inline size_t _tsc_io_uart_read(void *self, uint8_t *buf, size_t len) {
    (void)self;
    if (len == 0) return 0;
    while (!(UCSR0A & (1 << RXC0))) {}     /* block for the first byte */
    size_t n = 0;
    do {
        buf[n++] = UDR0;
        if (n == len) break;
    } while (UCSR0A & (1 << RXC0));       /* then drain what is available */
    return n;
}
static inline size_t _tsc_io_uart_write(void *self, const uint8_t *buf, size_t len) {
    (void)self;
    for (size_t i = 0; i < len; i++) {
        while (!(UCSR0A & (1 << UDRE0))) {}
        UDR0 = buf[i];
    }
    return len;
}
static const Reader_vtable _tsc_stdin_vt  = { _tsc_io_uart_read };
static const Writer_vtable _tsc_stdout_vt = { _tsc_io_uart_write };
static const Writer_vtable _tsc_stderr_vt = { _tsc_io_uart_write };

static inline Reader tsc_stdin(void)  { Reader r = { NULL, &_tsc_stdin_vt };  return r; }
static inline Writer tsc_stdout(void) { Writer w = { NULL, &_tsc_stdout_vt }; return w; }
static inline Writer tsc_stderr(void) { Writer w = { NULL, &_tsc_stderr_vt }; return w; }
/* Static-storage accessors for console.bind(process.stdout): tsc_console_bind
 * keeps the pointer, so a by-value temporary would dangle after the statement. */
static inline Writer *tsc_stdout_ptr(void) { static Writer w = { NULL, &_tsc_stdout_vt }; return &w; }
static inline Writer *tsc_stderr_ptr(void) { static Writer w = { NULL, &_tsc_stderr_vt }; return &w; }

#elif defined(TSC_CONSOLE_UART) && (defined(__arm__) || defined(__thumb__))

/* semihosting — served by QEMU (-semihosting) and debug probes; same contract
 * as the console transport of #326: BKPT 0xAB halts a standalone core, so
 * production firmware binds its own transport instead. */
static inline size_t _tsc_io_sh_write(void *self, const uint8_t *buf, size_t len) {
    (void)self;
    struct { const char *p; unsigned long len; } blk = { (const char *)buf, (unsigned long)len };
    register unsigned long r0 __asm__("r0") = 0x05; /* SYS_WRITE */
    register unsigned long r1 __asm__("r1") = (unsigned long)&blk;
    __asm__ volatile ("bkpt 0xAB" : "+r" (r0) : "r" (r1) : "memory");
    return len;
}
static inline size_t _tsc_io_sh_read(void *self, uint8_t *buf, size_t len) {
    (void)self;
    for (size_t i = 0; i < len; i++) {
        register unsigned long r0 __asm__("r0") = 0x07; /* SYS_READC */
        __asm__ volatile ("bkpt 0xAB" : "+r" (r0) :: "memory");
        buf[i] = (uint8_t)r0;
    }
    return len;
}
static const Reader_vtable _tsc_stdin_vt  = { _tsc_io_sh_read };
static const Writer_vtable _tsc_stdout_vt = { _tsc_io_sh_write };
static const Writer_vtable _tsc_stderr_vt = { _tsc_io_sh_write };

static inline Reader tsc_stdin(void)  { Reader r = { NULL, &_tsc_stdin_vt };  return r; }
static inline Writer tsc_stdout(void) { Writer w = { NULL, &_tsc_stdout_vt }; return w; }
static inline Writer tsc_stderr(void) { Writer w = { NULL, &_tsc_stderr_vt }; return w; }
static inline Writer *tsc_stdout_ptr(void) { static Writer w = { NULL, &_tsc_stdout_vt }; return &w; }
static inline Writer *tsc_stderr_ptr(void) { static Writer w = { NULL, &_tsc_stderr_vt }; return &w; }

#else
#  ifdef _WIN32
#    include <io.h>
#    define tsc_read(fd, buf, n)  _read((fd), (buf), (unsigned)(n))
#    define tsc_write(fd, buf, n) _write((fd), (buf), (unsigned)(n))
#    ifndef _SSIZE_T_DEFINED
typedef int ssize_t;
#      define _SSIZE_T_DEFINED
#    endif
#  else
#    include <unistd.h>
#    define tsc_read(fd, buf, n)  read((fd), (buf), (n))
#    define tsc_write(fd, buf, n) write((fd), (buf), (n))
#  endif

static inline size_t _tsc_io_fd_read(void *self, uint8_t *buf, size_t len) {
    ssize_t n = tsc_read((int)(intptr_t)self, buf, len);
    return (n <= 0) ? 0 : (size_t)n;
}
static inline size_t _tsc_io_fd_write(void *self, const uint8_t *buf, size_t len) {
    ssize_t n = tsc_write((int)(intptr_t)self, buf, len);
    return (n <= 0) ? 0 : (size_t)n;
}
static const Reader_vtable _tsc_stdin_vt  = { _tsc_io_fd_read };
static const Writer_vtable _tsc_stdout_vt = { _tsc_io_fd_write };
static const Writer_vtable _tsc_stderr_vt = { _tsc_io_fd_write };

static inline Reader tsc_stdin(void)  { Reader r = { (void *)(intptr_t)0, &_tsc_stdin_vt };  return r; }
static inline Writer tsc_stdout(void) { Writer w = { (void *)(intptr_t)1, &_tsc_stdout_vt }; return w; }
static inline Writer tsc_stderr(void) { Writer w = { (void *)(intptr_t)2, &_tsc_stderr_vt }; return w; }
static inline Writer *tsc_stdout_ptr(void) { static Writer w = { (void *)(intptr_t)1, &_tsc_stdout_vt }; return &w; }
static inline Writer *tsc_stderr_ptr(void) { static Writer w = { (void *)(intptr_t)2, &_tsc_stderr_vt }; return &w; }
#endif

/* -------------------------------------------------------------------------
 * Helpers (all transports — everything below goes through the vtable)
 * ------------------------------------------------------------------------- */
static inline void _tsc_write_str_bytes(Writer w, String s) {
    if (s.capacity != 0) {
        w.vtable->write(w.self, (const uint8_t *)s.data, s.length);
        return;
    }
    /* flash-backed String (AVR STR_LIT convention: capacity == 0) — the data
     * pointer cannot be handed to a byte-oriented write, stream byte-wise */
    for (size_t i = 0; i < s.length; i++) {
        uint8_t b =
#ifdef __AVR__
            pgm_read_byte(&s.data[i]);
#else
            (uint8_t)s.data[i];
#endif
        w.vtable->write(w.self, &b, 1);
    }
}

/* -------------------------------------------------------------------------
 * Async variants — incremental polling (PLAN-IO phase 8, #331).
 * init prepares the state and never touches the stream; poll advances the
 * transfer by exactly one vtable call. On blocking transports (desktop fds,
 * AVR UART) a poll blocks until its chunk is available — cooperative between
 * chunks; true non-blocking multiplexing is future work.
 * ------------------------------------------------------------------------- */
static inline TscPipeAwaitable tsc_pipe_async(Reader r, Writer w) {
    TscPipeAwaitable a;
    a._done = false; a._r = r; a._w = w; a._off = 0; a._pending = 0;
    return a;
}
static inline void tsc_pipe_poll(TscPipeAwaitable *a) {
    if (a->_done) return;
    if (a->_pending > 0) {                      /* drain the pending chunk first */
        size_t n = a->_w.vtable->write(a->_w.self, a->_tmp + a->_off, a->_pending);
        a->_off += n; a->_pending -= n;
        return;
    }
    size_t n = a->_r.vtable->read(a->_r.self, a->_tmp, sizeof(a->_tmp));
    if (n == 0) { a->_done = true; return; }    /* EOF */
    a->_off = 0; a->_pending = n;
}

static inline TscReadAllAwaitable tsc_read_all_async(Reader r) {
    TscReadAllAwaitable a;
    size_t cap = 4096;
    uint8_t *buf = (uint8_t *)malloc(cap);
    a._done = (buf == NULL);
    a._result = buf ? (Array_u8){ .data = buf, .length = 0, .capacity = cap } : (Array_u8){0};
    a._r = r;
    return a;
}
static inline void tsc_read_all_poll(TscReadAllAwaitable *a) {
    if (a->_done) return;
    if (a->_result.length == a->_result.capacity) {   /* full: grow x2 */
        size_t cap = a->_result.capacity * 2;
        uint8_t *nb = (uint8_t *)realloc(a->_result.data, cap);
        if (!nb) { a->_done = true; return; }         /* OOM: deliver what we have */
        a->_result.data = nb; a->_result.capacity = cap;
    }
    size_t n = a->_r.vtable->read(a->_r.self, a->_result.data + a->_result.length,
                                  a->_result.capacity - a->_result.length);
    if (n == 0) { a->_done = true; return; }          /* EOF */
    a->_result.length += n;
}

static inline TscWriteAllAwaitable tsc_write_all_async(Writer w, const uint8_t *buf, size_t len) {
    TscWriteAllAwaitable a;
    a._done = (len == 0);
    a._w = w; a._buf = buf; a._len = len; a._pos = 0;
    return a;
}
static inline void tsc_write_all_poll(TscWriteAllAwaitable *a) {
    if (a->_done) return;
    a->_pos += a->_w.vtable->write(a->_w.self, a->_buf + a->_pos, a->_len - a->_pos);
    if (a->_pos >= a->_len) a->_done = true;
}

static inline TscReadLineAwaitable tsc_read_line_async(Reader r) {
    TscReadLineAwaitable a;
    size_t cap = 256;
    char *buf = (char *)malloc(cap);
    a._done = (buf == NULL);
    a._result = (String){0};
    a._eof = (buf == NULL);
    a._r = r;
    a._acc = buf; a._cap = buf ? cap : 0; a._len = 0;
    return a;
}
static inline void tsc_read_line_poll(TscReadLineAwaitable *a) {
    if (a->_done) return;
    uint8_t c;
    size_t n = a->_r.vtable->read(a->_r.self, &c, 1);
    bool eol = false;
    if (n == 0) { eol = true; a->_eof = (a->_len == 0); }     /* EOF before any byte */
    else if (c == '\n') { eol = true; }
    else if (a->_len + 1 < a->_cap) { a->_acc[a->_len++] = (char)c; }
    else {                                                     /* full: grow x2 */
        size_t cap = a->_cap * 2;
        char *nb = (char *)realloc(a->_acc, cap);
        if (nb) { a->_acc = nb; a->_cap = cap; a->_acc[a->_len++] = (char)c; }
        else { eol = true; }                                   /* OOM: deliver what we have */
    }
    if (!eol) return;
    a->_done = true;
    if (a->_acc) {
        a->_acc[a->_len] = '\0';
        a->_result = (String){ .data = a->_acc, .length = a->_len, .capacity = a->_cap };
    }
}

/* Extract the readLine result as an optional: null = EOF before any byte.
 * Call once the awaitable is _done. */
static inline opt_String tsc_read_line_take(TscReadLineAwaitable *a) {
    opt_String o;
    o.has_value = !a->_eof;
    o.value = a->_result;
    return o;
}

static inline TscWriteStrAwaitable tsc_write_str_async(Writer w, String s) {
    TscWriteStrAwaitable a;
    a._done = (s.length == 0);
    a._w = w; a._s = s; a._pos = 0;
    return a;
}
static inline void tsc_write_str_poll(TscWriteStrAwaitable *a) {
    if (a->_done) return;
    if (a->_s.capacity != 0) {                 /* RAM string: one write call per poll */
        size_t n = a->_w.vtable->write(a->_w.self,
            (const uint8_t *)a->_s.data + a->_pos, a->_s.length - a->_pos);
        a->_pos += n;
    } else {                                   /* flash-backed (AVR STR_LIT): byte-wise */
        uint8_t tmp[32];
        size_t n = 0;
        while (n < sizeof(tmp) && a->_pos < a->_s.length) {
            tmp[n++] =
#ifdef __AVR__
                pgm_read_byte(&a->_s.data[a->_pos]);
#else
                (uint8_t)a->_s.data[a->_pos];
#endif
            a->_pos++;
        }
        if (n > 0) a->_w.vtable->write(a->_w.self, tmp, n);
    }
    if (a->_pos >= a->_s.length) a->_done = true;
}
