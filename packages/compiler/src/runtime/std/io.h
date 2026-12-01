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

typedef struct { bool _done; }                            TscPipeAwaitable;
typedef struct { bool _done; Array_u8 _result; }          TscReadAllAwaitable;
typedef struct { bool _done; }                            TscWriteAllAwaitable;
typedef struct { bool _done; String _result; bool _eof; } TscReadLineAwaitable;
typedef struct { bool _done; }                            TscWriteStrAwaitable;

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

static inline Array_u8 _tsc_read_all(Reader r) {
    size_t cap = 4096, len = 0;
    uint8_t *buf = (uint8_t *)malloc(cap);
    if (!buf) return (Array_u8){0};
    for (;;) {
        if (len == cap) {
            cap *= 2;
            uint8_t *nb = (uint8_t *)realloc(buf, cap);
            if (!nb) { free(buf); return (Array_u8){0}; }
            buf = nb;
        }
        size_t n = r.vtable->read(r.self, buf + len, cap - len);
        if (n == 0) break;
        len += n;
    }
    return (Array_u8){ .data = buf, .length = len, .capacity = cap };
}

static inline String _tsc_read_line(Reader r, bool *eof_out) {
    size_t cap = 256, len = 0;
    char *buf = (char *)malloc(cap);
    if (!buf) { *eof_out = true; return (String){0}; }
    bool got_eof = false;
    for (;;) {
        if (len == cap) {
            cap *= 2;
            char *nb = (char *)realloc(buf, cap);
            if (!nb) { free(buf); *eof_out = true; return (String){0}; }
            buf = nb;
        }
        uint8_t c;
        size_t n = r.vtable->read(r.self, &c, 1);
        if (n == 0) { got_eof = true; break; }
        if (c == '\n') break;
        buf[len++] = (char)c;
    }
    buf[len] = '\0';
    *eof_out = got_eof && len == 0;
    return (String){ .data = buf, .length = len, .capacity = cap };
}

/* -------------------------------------------------------------------------
 * Async variants (sync-over-async — honest polling arrives with PLAN-IO
 * phase 8; the awaited state machine contract stays identical)
 * ------------------------------------------------------------------------- */
static inline TscPipeAwaitable tsc_pipe_async(Reader r, Writer w) {
#ifdef __AVR__
    uint8_t tmp[64];      /* AVR stack is a few hundred bytes — keep chunks small */
#else
    uint8_t tmp[4096];
#endif
    for (;;) {
        size_t n = r.vtable->read(r.self, tmp, sizeof(tmp));
        if (n == 0) break;
        w.vtable->write(w.self, tmp, n);
    }
    return (TscPipeAwaitable){ ._done = true };
}
static inline void tsc_pipe_poll(TscPipeAwaitable *a) { a->_done = true; }

static inline TscReadAllAwaitable tsc_read_all_async(Reader r) {
    return (TscReadAllAwaitable){ ._done = true, ._result = _tsc_read_all(r) };
}
static inline void tsc_read_all_poll(TscReadAllAwaitable *a) { a->_done = true; }

static inline TscWriteAllAwaitable tsc_write_all_async(Writer w, const uint8_t *buf, size_t len) {
    w.vtable->write(w.self, buf, len);
    return (TscWriteAllAwaitable){ ._done = true };
}
static inline void tsc_write_all_poll(TscWriteAllAwaitable *a) { a->_done = true; }

static inline TscReadLineAwaitable tsc_read_line_async(Reader r) {
    bool eof = false;
    String line = _tsc_read_line(r, &eof);
    return (TscReadLineAwaitable){ ._done = true, ._result = line, ._eof = eof };
}
static inline void tsc_read_line_poll(TscReadLineAwaitable *a) { a->_done = true; }

static inline TscWriteStrAwaitable tsc_write_str_async(Writer w, String s) {
    _tsc_write_str_bytes(w, s);
    return (TscWriteStrAwaitable){ ._done = true };
}
static inline void tsc_write_str_poll(TscWriteStrAwaitable *a) { a->_done = true; }
