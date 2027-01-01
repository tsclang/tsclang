/* std/net.h — TSClang networking (BSD sockets, non-blocking, select-multiplexed)
 *
 * #338: every awaitable follows the not-ready contract — an init/poll that
 * cannot progress without blocking registers its fd in the global wait-set
 * and returns _done=false; the cooperative driver calls tsc_net_wait()
 * between poll passes (select capped at 10 ms so timers/state machines keep
 * stepping). Sockets are created non-blocking (O_NONBLOCK / FIONBIO); the
 * callback form net.listen(port, handler) is an accept-pump folded into the
 * same wait — its listening fd sits in the read set permanently.
 *
 * Emission contract (async-emit): initFn(rawArgs..., args...), pollFn(&await)
 * — so each awaitable carries everything its poll needs (socket, buffer,
 * offset, listening fd). Pins reference struct/function names only, which
 * keeps the struct extensions below pin-compatible.
 *
 * Known limitations (documented in spec 14-stdlib-net):
 *  - name resolution is synchronous (getaddrinfo): numeric IPs resolve
 *    instantly, a DNS name may stall the driver once at connect init;
 *  - IPv4 only; select()-based multiplexing (fd_set is small on Win32,
 *    FD_SETSIZE=64 — desktop tests use a handful of fds);
 *  - readAll keeps the pre-#338 blocking bulk read (not multiplexed);
 *  - udp receive is a blocking recvfrom;
 *  - fetch/HttpServer/WebSocket remain stubs.
 */
#pragma once
#define TSC_STD_NET_H
#include <stdint.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#  include <winsock2.h>
#  include <ws2tcpip.h>
typedef SOCKET tsc_sock_t;
#  define TSC_INVALID_SOCK INVALID_SOCKET
#  define tsc_close_sock(s) closesocket(s)
#  define tsc_sock_send(s, b, n)  send((s), (const char *)(b), (int)(n), 0)
#  define tsc_sock_recv(s, b, n)  recv((s), (char *)(b), (int)(n), 0)
static inline void _tsc_net_init(void) {
    static bool _done = false;
    if (_done) return;
    WSADATA wd; /* lazy: the first net call, not program start */
    WSAStartup(MAKEWORD(2, 2), &wd);
    _done = true;
}
static inline void _tsc_sock_nonblock(tsc_sock_t fd) {
    u_long one = 1;
    ioctlsocket(fd, FIONBIO, &one);
}
static inline bool _tsc_sock_would_block(void) { return WSAGetLastError() == WSAEWOULDBLOCK; }
static inline bool _tsc_sock_in_progress(void)  { return WSAGetLastError() == WSAEWOULDBLOCK; }
#else
#  include <sys/types.h>
#  include <sys/socket.h>
#  include <sys/select.h>
#  include <netdb.h>
#  include <netinet/in.h>
#  include <arpa/inet.h>
#  include <unistd.h>
#  include <fcntl.h>
#  include <errno.h>
#  include <signal.h>
typedef int tsc_sock_t;
#  define TSC_INVALID_SOCK (-1)
#  define tsc_close_sock(s) close(s)
#  define tsc_sock_send(s, b, n)  send((s), (const char *)(b), (int)(n), 0)
#  define tsc_sock_recv(s, b, n)  recv((s), (char *)(b), (int)(n), 0)
static inline void _tsc_net_init(void) {
    static bool _done = false;
    if (_done) return;
    /* A peer closing its socket mid-echo must not kill the process. */
    signal(SIGPIPE, SIG_IGN);
    _done = true;
}
static inline void _tsc_sock_nonblock(tsc_sock_t fd) {
    int fl = fcntl(fd, F_GETFL, 0);
    fcntl(fd, F_SETFL, fl | O_NONBLOCK);
}
static inline bool _tsc_sock_would_block(void) { return errno == EAGAIN || errno == EWOULDBLOCK; }
static inline bool _tsc_sock_in_progress(void)  { return errno == EINPROGRESS; }
#endif

/* -------------------------------------------------------------------------
 * Types
 * ------------------------------------------------------------------------- */
typedef struct { bool ok; int32_t status; String body; } TscResponse;
typedef struct { String url; String method; String body; } TscRequest;
typedef struct { String method; String body; } TscFetchOptions;
typedef struct { bool _done; struct { bool ok; TscResponse value; } _result; } TscFetchAwaitable;

typedef struct { int32_t _fd; } TscSocket;
/* #338: connect parks the fd when connect() reports EINPROGRESS; _addr is
 * the resolved destination kept for the writable-completion check. */
typedef struct {
    bool _done; TscSocket _result;
    bool _in_progress; int32_t _fd; struct sockaddr_in _addr;
} TscConnectAwaitable;
/* #338: incremental send — _sock/_data live in the awaitable (poll takes no
 * other arguments), _off tracks how much was written so far. */
typedef struct {
    bool _done; TscSocket _sock; String _data;
    size_t _off; bool _failed;
} TscSocketWriteAwaitable;
/* #338: incremental line read — _buf/_len/_cap accumulate until '\n' or EOF;
 * _eof keeps the io.h contract: EOF before any byte → null. */
typedef struct {
    bool _done; String _result; bool _eof;
    TscSocket _sock; char *_buf; size_t _len; size_t _cap;
} TscSocketReadLineAwaitable;
typedef struct { bool _done; String _result; } TscSocketReadAllAwaitable;
/* #338: accept parks the listening fd — kept inside the awaitable because
 * poll receives only the awaitable pointer. */
typedef struct { bool _done; TscSocket _result; int32_t _listen_fd; } TscServerAcceptAwaitable;

/* sock.readLine() shares the std/io readLine contract: string | null,
 * null = EOF before any byte (#331 step B). Guarded: io.h owns the type
 * when both headers are included. */
#ifndef TSC_OPT_STRING_DEFINED
#define TSC_OPT_STRING_DEFINED
typedef struct { bool has_value; String value; } opt_String;
#endif

typedef struct { int32_t _fd; } TscUdpSocket;
typedef struct { bool _done; }  TscUdpSendAwaitable;
typedef struct { bool _done; }  TscUdpBindAwaitable;
typedef struct {
    uint8_t *data; size_t length;
    String addr; int32_t port;
} TscUdpPacket;
typedef struct { bool _done; TscUdpPacket _result; } TscUdpReceiveAwaitable;

typedef struct { int32_t _fd; } TscTcpServer;
typedef struct { bool _done; }  TscServerListenAwaitable;

typedef void (*TscRouteHandler)(TscRequest *req, TscResponse *res);
typedef struct { int32_t port; } TscHttpServer;

/* -------------------------------------------------------------------------
 * Wait-set (#338): fds parked by not-ready polls, plus callback servers
 * whose listening sockets are multiplexed by the same wait.
 * ------------------------------------------------------------------------- */
#define TSC_NET_WAIT_MAX 64
typedef struct { int32_t fd; bool want_write; } _tsc_wait_ent;
static _tsc_wait_ent _tsc_wait_set[TSC_NET_WAIT_MAX];
static int _tsc_wait_count = 0;

/* Callback servers (net.listen(port, handler)): accept-pumped in the wait. */
#define TSC_NET_CB_MAX 4
typedef struct { int32_t fd; void (*handler)(TscSocket *); } _tsc_cb_server;
static _tsc_cb_server _tsc_cb_servers[TSC_NET_CB_MAX];
static int _tsc_cb_count = 0;

static inline void _tsc_net_wait_add(int32_t fd, bool want_write) {
    if (fd < 0) return;
    for (int i = 0; i < _tsc_wait_count; i++) {
        if (_tsc_wait_set[i].fd == fd) { _tsc_wait_set[i].want_write = want_write; return; }
    }
    if (_tsc_wait_count < TSC_NET_WAIT_MAX) {
        _tsc_wait_set[_tsc_wait_count].fd = fd;
        _tsc_wait_set[_tsc_wait_count].want_write = want_write;
        _tsc_wait_count++;
    }
}

static inline void _tsc_net_wait_remove(int32_t fd) {
    for (int i = 0; i < _tsc_wait_count; i++) {
        if (_tsc_wait_set[i].fd == fd) {
            for (int j = i; j < _tsc_wait_count - 1; j++) _tsc_wait_set[j] = _tsc_wait_set[j + 1];
            _tsc_wait_count--;
            return;
        }
    }
}

static inline bool tsc_net_wait_pending(void) {
    return _tsc_wait_count > 0 || _tsc_cb_count > 0;
}

/* The cooperative driver hook: park until a watched fd (or a callback
 * server's listening socket) is ready, at most 10 ms — a quiet network must
 * never starve timers or other state machines. Callback servers pump their
 * backlog first so handlers run synchronously on fresh sockets. */
static inline void tsc_net_wait(void) {
    if (_tsc_wait_count == 0 && _tsc_cb_count == 0) return;
    fd_set rf, wf;
    FD_ZERO(&rf); FD_ZERO(&wf);
    int maxfd = -1;
    for (int i = 0; i < _tsc_wait_count; i++) {
        tsc_sock_t fd = (tsc_sock_t)_tsc_wait_set[i].fd;
        if (_tsc_wait_set[i].want_write) FD_SET(fd, &wf);
        else                            FD_SET(fd, &rf);
        if ((int)fd > maxfd) maxfd = (int)fd;
    }
    for (int i = 0; i < _tsc_cb_count; i++) {
        tsc_sock_t fd = (tsc_sock_t)_tsc_cb_servers[i].fd;
        FD_SET(fd, &rf);
        if ((int)fd > maxfd) maxfd = (int)fd;
    }
    struct timeval tv = { .tv_sec = 0, .tv_usec = 10 * 1000 };
    if (select(maxfd + 1, &rf, &wf, NULL, &tv) <= 0) return;
    for (int i = 0; i < _tsc_cb_count; i++) {
        tsc_sock_t lfd = (tsc_sock_t)_tsc_cb_servers[i].fd;
        if (!FD_ISSET(lfd, &rf)) continue;
        for (;;) {
            tsc_sock_t fd = accept(lfd, NULL, NULL);
            if (fd == TSC_INVALID_SOCK) break;
            _tsc_sock_nonblock(fd);
            TscSocket s = { ._fd = (int32_t)fd };
            _tsc_cb_servers[i].handler(&s);
        }
    }
}

/* -------------------------------------------------------------------------
 * TCP client
 * ------------------------------------------------------------------------- */
static inline TscConnectAwaitable tsc_net_connect_async(String host, int32_t port) {
    _tsc_net_init();
    TscConnectAwaitable a;
    memset(&a, 0, sizeof(a));
    a._result = (TscSocket){ ._fd = -1 };

    char *h = (char *)malloc(host.length + 1);
    if (!h) { a._done = true; return a; } /* out of memory → degraded fd<0 */
    memcpy(h, host.data, host.length); h[host.length] = '\0';

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port = htons((uint16_t)port);
    if (inet_pton(AF_INET, h, &addr.sin_addr) != 1) {
        /* Not a numeric IP — resolve synchronously (documented limitation). */
        struct addrinfo hints, *res = NULL;
        memset(&hints, 0, sizeof(hints));
        hints.ai_family = AF_INET;
        hints.ai_socktype = SOCK_STREAM;
        char port_str[16];
        snprintf(port_str, sizeof(port_str), "%d", (int)port);
        if (getaddrinfo(h, port_str, &hints, &res) != 0 || !res) {
            free(h);
            a._done = true;
            return a;
        }
        memcpy(&addr, res->ai_addr, sizeof(addr));
        freeaddrinfo(res);
    }
    free(h);

    tsc_sock_t fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd == TSC_INVALID_SOCK) { a._done = true; return a; }
    _tsc_sock_nonblock(fd);

    if (connect(fd, (struct sockaddr *)&addr, sizeof(addr)) == 0) {
        a._done = true;
        a._result = (TscSocket){ ._fd = (int32_t)fd };
        return a;
    }
    if (_tsc_sock_in_progress()) {
        a._in_progress = true;
        a._fd = (int32_t)fd;
        a._addr = addr;
        _tsc_net_wait_add(a._fd, true);
        return a;
    }
    tsc_close_sock(fd);
    a._done = true; /* hard failure → degraded invalid socket */
    return a;
}

static inline void tsc_net_connect_poll(TscConnectAwaitable *a) {
    if (a->_done) return;
    fd_set wf;
    FD_ZERO(&wf);
    FD_SET((tsc_sock_t)a->_fd, &wf);
    struct timeval tv = { .tv_sec = 0, .tv_usec = 0 };
    if (select((int)a->_fd + 1, NULL, &wf, NULL, &tv) <= 0) return; /* still in flight */
    int err = 0;
    socklen_t el = sizeof(err);
    getsockopt((tsc_sock_t)a->_fd, SOL_SOCKET, SO_ERROR, (char *)&err, &el);
    _tsc_net_wait_remove(a->_fd);
    a->_in_progress = false;
    a->_done = true;
    if (err == 0) {
        a->_result = (TscSocket){ ._fd = a->_fd };
    } else {
        tsc_close_sock((tsc_sock_t)a->_fd);
        a->_result = (TscSocket){ ._fd = -1 };
    }
}

static inline void tsc_socket_close(TscSocket *s) {
    if (s->_fd >= 0) {
        _tsc_net_wait_remove(s->_fd);
        tsc_close_sock((tsc_sock_t)s->_fd);
        s->_fd = -1;
    }
}

/* -------------------------------------------------------------------------
 * TCP socket I/O — incremental, not-ready aware
 * ------------------------------------------------------------------------- */
static inline TscSocketWriteAwaitable tsc_socket_write_async(TscSocket *s, String data) {
    TscSocketWriteAwaitable a;
    a._sock = *s;
    a._data = data;
    a._off = 0;
    a._failed = false;
    a._done = false;
    if (s->_fd < 0) { a._failed = true; a._done = true; return a; }
    /* Fast path: the whole line usually fits the socket buffer. */
    int n = (int)tsc_sock_send((tsc_sock_t)s->_fd, data.data, data.length);
    if (n > 0) {
        a._off = (size_t)n;
        a._done = a._off >= data.length;
    } else if (n < 0 && !_tsc_sock_would_block()) {
        a._failed = true;
        a._done = true;
    } else {
        _tsc_net_wait_add(s->_fd, true);
    }
    return a;
}

static inline void tsc_socket_write_poll(TscSocketWriteAwaitable *a) {
    if (a->_done) return;
    tsc_sock_t fd = (tsc_sock_t)a->_sock._fd;
    if (fd == TSC_INVALID_SOCK) { a->_failed = true; a->_done = true; return; }
    size_t left = a->_data.length - a->_off;
    int n = (int)tsc_sock_send(fd, a->_data.data + a->_off, left);
    if (n > 0) {
        a->_off += (size_t)n;
        if (a->_off >= a->_data.length) {
            _tsc_net_wait_remove(a->_sock._fd);
            a->_done = true;
        }
        return;
    }
    if (n < 0 && _tsc_sock_would_block()) {
        _tsc_net_wait_add(a->_sock._fd, true);
        return; /* not ready */
    }
    /* EPIPE/ECONNRESET: the peer is gone — surface a completed failed write. */
    a->_failed = true;
    a->_done = true;
}

static inline TscSocketReadLineAwaitable tsc_socket_readline_async(TscSocket *s) {
    TscSocketReadLineAwaitable a;
    memset(&a, 0, sizeof(a));
    a._sock = *s;
    if (s->_fd < 0) { a._eof = true; a._done = true; return a; }
    a._cap = 128;
    a._buf = (char *)malloc(a._cap);
    if (!a._buf) { a._eof = true; a._done = true; }
    return a;
}

static inline void tsc_socket_readline_poll(TscSocketReadLineAwaitable *a) {
    if (a->_done) return;
    tsc_sock_t fd = (tsc_sock_t)a->_sock._fd;
    if (fd == TSC_INVALID_SOCK) {
        a->_eof = (a->_len == 0);
        a->_done = true;
        return;
    }
    for (;;) {
        if (a->_len + 1 >= a->_cap) {
            a->_cap *= 2;
            char *nb = (char *)realloc(a->_buf, a->_cap);
            if (!nb) {
                free(a->_buf);
                a->_buf = NULL;
                a->_eof = true;
                a->_done = true;
                return;
            }
            a->_buf = nb;
        }
        size_t room = a->_cap - a->_len - 1;
        int n = (int)tsc_sock_recv(fd, a->_buf + a->_len, room);
        if (n > 0) {
            /* Hand back everything up to the first newline (strip \r). */
            for (size_t i = a->_len; i < a->_len + (size_t)n; i++) {
                if (a->_buf[i] == '\n') {
                    size_t end = i;
                    if (end > 0 && a->_buf[end - 1] == '\r') end--;
                    a->_buf[end] = '\0';
                    a->_result = (String){ .data = a->_buf, .length = end, .capacity = a->_cap };
                    _tsc_net_wait_remove(a->_sock._fd);
                    a->_done = true;
                    return;
                }
            }
            a->_len += (size_t)n;
            continue; /* drain what already arrived */
        }
        if (n == 0) {
            /* EOF: the accumulated bytes are the final line, or null. */
            _tsc_net_wait_remove(a->_sock._fd);
            a->_eof = (a->_len == 0);
            if (a->_eof) {
                if (a->_buf) { free(a->_buf); a->_buf = NULL; }
            } else {
                a->_buf[a->_len] = '\0';
                a->_result = (String){ .data = a->_buf, .length = a->_len, .capacity = a->_cap };
            }
            a->_done = true;
            return;
        }
        if (_tsc_sock_would_block()) {
            _tsc_net_wait_add(a->_sock._fd, false);
            return; /* not ready */
        }
        /* Hard error: treat as EOF. */
        _tsc_net_wait_remove(a->_sock._fd);
        a->_eof = (a->_len == 0);
        if (a->_eof) {
            if (a->_buf) { free(a->_buf); a->_buf = NULL; }
        } else {
            a->_buf[a->_len] = '\0';
            a->_result = (String){ .data = a->_buf, .length = a->_len, .capacity = a->_cap };
        }
        a->_done = true;
        return;
    }
}

/* Extract the readLine result as an optional: null = EOF before any byte. */
static inline opt_String tsc_socket_readline_take(TscSocketReadLineAwaitable *a) {
    opt_String o;
    o.has_value = !a->_eof;
    o.value = a->_result;
    return o;
}

static inline TscSocketReadAllAwaitable tsc_socket_readall_async(TscSocket *s) {
    /* Blocking bulk read — kept from the pre-#338 runtime (readLine is the
     * multiplexed path; see the header comment). */
    TscSocketReadAllAwaitable a = { ._done = true };
    size_t cap = 4096, len = 0;
    char *buf = (char *)malloc(cap);
    if (!buf) return a;
    for (;;) {
        if (len == cap) {
            cap *= 2;
            char *nb = (char *)realloc(buf, cap);
            if (!nb) { free(buf); return a; }
            buf = nb;
        }
        int n = (int)tsc_sock_recv((tsc_sock_t)s->_fd, buf + len, (int)(cap - len));
        if (n <= 0) break;
        len += (size_t)n;
    }
    buf[len] = '\0';
    a._result = (String){ .data = buf, .length = len, .capacity = cap };
    return a;
}
static inline void tsc_socket_readall_poll(TscSocketReadAllAwaitable *a) { a->_done = true; }

/* -------------------------------------------------------------------------
 * TCP server — the accept API (#338): net.listen(port) opens the listening
 * socket synchronously (bind + listen + nonblock); await srv.accept()
 * parks the listening fd in the wait-set.
 * ------------------------------------------------------------------------- */
static inline TscTcpServer tsc_net_server_open(int32_t port) {
    _tsc_net_init();
    TscTcpServer srv = { ._fd = -1 };
    tsc_sock_t fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd == TSC_INVALID_SOCK) return srv;
    int one = 1;
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, (const char *)&one, sizeof(one));
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons((uint16_t)port);
    if (bind(fd, (struct sockaddr *)&addr, sizeof(addr)) != 0) { tsc_close_sock(fd); return srv; }
    if (listen(fd, 16) != 0) { tsc_close_sock(fd); return srv; }
    _tsc_sock_nonblock(fd);
    srv._fd = (int32_t)fd;
    return srv;
}

static inline TscServerAcceptAwaitable tsc_server_accept_async(TscTcpServer *srv) {
    TscServerAcceptAwaitable a;
    a._done = false;
    a._listen_fd = srv->_fd;
    a._result = (TscSocket){ ._fd = -1 };
    if (srv->_fd < 0) { a._done = true; return a; }
    /* Fast path: the backlog may already hold a connection. */
    tsc_sock_t fd = accept((tsc_sock_t)srv->_fd, NULL, NULL);
    if (fd != TSC_INVALID_SOCK) {
        _tsc_sock_nonblock(fd);
        a._done = true;
        a._result = (TscSocket){ ._fd = (int32_t)fd };
    } else {
        _tsc_net_wait_add(srv->_fd, false);
    }
    return a;
}

static inline void tsc_server_accept_poll(TscServerAcceptAwaitable *a) {
    if (a->_done) return;
    tsc_sock_t fd = accept((tsc_sock_t)a->_listen_fd, NULL, NULL);
    if (fd != TSC_INVALID_SOCK) {
        _tsc_sock_nonblock(fd);
        _tsc_net_wait_remove(a->_listen_fd);
        a->_done = true;
        a->_result = (TscSocket){ ._fd = (int32_t)fd };
        return;
    }
    if (!_tsc_sock_would_block()) {
        /* Listener closed: surface a degraded invalid socket. */
        _tsc_net_wait_remove(a->_listen_fd);
        a->_done = true;
        return;
    }
    _tsc_net_wait_add(a->_listen_fd, false);
}

static inline void tsc_server_close(TscTcpServer *srv) {
    if (srv->_fd >= 0) {
        _tsc_net_wait_remove(srv->_fd);
        tsc_close_sock((tsc_sock_t)srv->_fd);
        srv->_fd = -1;
    }
}

/* Callback server (net.listen(port, handler)): the handler runs
 * synchronously on the fresh socket inside the accept-pump in the wait. */
static inline void tsc_net_listen(int32_t port, void (*handler)(TscSocket *)) {
    _tsc_net_init();
    TscTcpServer srv = tsc_net_server_open(port);
    if (srv._fd < 0) return;
    if (_tsc_cb_count < TSC_NET_CB_MAX) {
        _tsc_cb_servers[_tsc_cb_count].fd = srv._fd;
        _tsc_cb_servers[_tsc_cb_count].handler = handler;
        _tsc_cb_count++;
    } else {
        tsc_close_sock((tsc_sock_t)srv._fd);
    }
}

/* -------------------------------------------------------------------------
 * HTTP server (minimal stub — real implementation requires the event loop)
 * ------------------------------------------------------------------------- */
static inline TscHttpServer tsc_http_server_create(int32_t port) {
    return (TscHttpServer){ .port = port };
}
static inline void tsc_http_server_get(TscHttpServer *s, String path, TscRouteHandler h) {
    (void)s; (void)path; (void)h;
}
static inline void tsc_http_server_post(TscHttpServer *s, String path, TscRouteHandler h) {
    (void)s; (void)path; (void)h;
}
static inline void tsc_http_server_listen(TscHttpServer *s) { (void)s; }
static inline void tsc_response_text(TscResponse *res, String body) { (void)res; (void)body; }
static inline void tsc_response_json(TscResponse *res, String body) { (void)res; (void)body; }
static inline String tsc_request_param(TscRequest *req, String key) {
    (void)req; (void)key;
    return STR_LIT("");
}

/* -------------------------------------------------------------------------
 * Fetch (HTTP GET stub — no TLS, not multiplexed)
 * ------------------------------------------------------------------------- */
static inline TscFetchAwaitable tsc_fetch_async(String url, TscFetchOptions *opts) {
    (void)url; (void)opts;
    return (TscFetchAwaitable){
        ._done = true,
        ._result = { .ok = false, .value = { .ok = false, .status = 0, .body = STR_LIT("") } }
    };
}
static inline void tsc_fetch_poll(TscFetchAwaitable *a) { a->_done = true; }

/* -------------------------------------------------------------------------
 * UDP socket
 * ------------------------------------------------------------------------- */
static inline TscUdpSocket tsc_udp_create(void) {
    _tsc_net_init();
    tsc_sock_t fd = socket(AF_INET, SOCK_DGRAM, 0);
    if (fd == TSC_INVALID_SOCK) return (TscUdpSocket){ ._fd = -1 };
    return (TscUdpSocket){ ._fd = (int32_t)fd };
}

static inline TscUdpBindAwaitable tsc_udp_bind_async(TscUdpSocket *udp, int32_t port) {
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = INADDR_ANY;
    addr.sin_port = htons((uint16_t)port);
    bind((tsc_sock_t)udp->_fd, (struct sockaddr *)&addr, sizeof(addr));
    return (TscUdpBindAwaitable){ ._done = true };
}
static inline void tsc_udp_bind_poll(TscUdpBindAwaitable *a) { a->_done = true; }

static inline TscUdpSendAwaitable tsc_udp_send_async(TscUdpSocket *udp, String addr, int32_t port,
                                                     const uint8_t *data, size_t len) {
    char *host = (char *)malloc(addr.length + 1);
    if (host) {
        memcpy(host, addr.data, addr.length);
        host[addr.length] = '\0';
        struct sockaddr_in dst;
        memset(&dst, 0, sizeof(dst));
        dst.sin_family = AF_INET;
        dst.sin_port = htons((uint16_t)port);
        dst.sin_addr.s_addr = inet_addr(host);
        free(host);
        sendto((tsc_sock_t)udp->_fd, (const char *)data, (int)len, 0,
               (struct sockaddr *)&dst, sizeof(dst));
    }
    return (TscUdpSendAwaitable){ ._done = true };
}
static inline void tsc_udp_send_poll(TscUdpSendAwaitable *a) { a->_done = true; }

static inline TscUdpReceiveAwaitable tsc_udp_receive_async(TscUdpSocket *udp) {
    uint8_t *buf = (uint8_t *)malloc(65536);
    if (!buf) return (TscUdpReceiveAwaitable){ ._done = true };
    struct sockaddr_in src;
    memset(&src, 0, sizeof(src));
    socklen_t srclen = sizeof(src);
    int n = (int)recvfrom((tsc_sock_t)udp->_fd, (char *)buf, 65536, 0,
                          (struct sockaddr *)&src, &srclen);
    if (n < 0) { free(buf); return (TscUdpReceiveAwaitable){ ._done = true }; }
    char ip[INET_ADDRSTRLEN];
    inet_ntop(AF_INET, &src.sin_addr, ip, sizeof(ip));
    size_t iplen = strlen(ip);
    char *ipbuf = (char *)malloc(iplen + 1);
    if (!ipbuf) { free(buf); return (TscUdpReceiveAwaitable){ ._done = true }; }
    memcpy(ipbuf, ip, iplen + 1);
    TscUdpPacket pkt = {
        .data = buf, .length = (size_t)n,
        .addr = { .data = ipbuf, .length = iplen, .capacity = iplen + 1 },
        .port = (int32_t)ntohs(src.sin_port),
    };
    return (TscUdpReceiveAwaitable){ ._done = true, ._result = pkt };
}
static inline void tsc_udp_receive_poll(TscUdpReceiveAwaitable *a) { a->_done = true; }
