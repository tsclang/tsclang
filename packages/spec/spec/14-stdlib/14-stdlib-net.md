# TSClang — std/net: реализация

> Spec status: verified · #338 (неблокирующее мультиплексирование)

> Детальная спецификация реализации `std/net`.
> Реализовано.

## Зависимости

- Desktop: **BSD sockets напрямую** — Win32 winsock2 (`WSAStartup` лениво при первом net-вызове, неблокировка `FIONBIO`), POSIX (`fcntl(O_NONBLOCK)`, `SIGPIPE` игнорируется в `_tsc_net_init`)
- Мультиплексирование: **`select`** — wait-set припаркованных fd + cb-серверы, таймаут 10 мс
- libuv для net **не используется** (async = инкрементальные poll поверх неблокирующих сокетов)
- Embedded: ошибка компилятора (нет BSD sockets)

## Контракт эмиссии await

Кодоген эмиссирует `initFn(rawArgs..., args...)`, но `pollFn(&await)` — poll всегда
**1-аргументный**. Поэтому каждый awaitable самодостаточен: сокет, данные, буфер
накопления или listening fd живут прямо в структуре.

## Неблокирующий контракт (#338)

Сокеты создаются **неблокирующими**. poll честно пытается продвинуть операцию
(неblocking `send`/`recv`/`accept`/connect-completion); операционная система
отвечает `EWOULDBLOCK` (Win32 `WSAEWOULDBLOCK`, POSIX `EAGAIN`/`EWOULDBLOCK`,
connect — `EINPROGRESS`):

1. poll кладёт fd в **wait-set** `_tsc_net_wait_add(fd, want_write)` и оставляет
   `_done = false` — операция «припаркована».
2. Драйвер между проходами вызывает хук `if (tsc_net_wait_pending()) tsc_net_wait();`
   — `select` по wait-set ∪ зарегистрированным cb-серверам, таймаут 10 мс
   (НЕ бесконечный: таймеры и остальные state machine не голодают).
3. Готовность fd → следующий poll операции завершает её и убирает fd из wait-set
   (`_tsc_net_wait_remove(fd)`).

Хук эмитится во **все формы драйвера** (static single/multi, libuv+bg uv_idle-колбэк,
cooperative+bg, no-bg) и гейтен `std/net`-импортом: не-net программы байтово
идентичны (символы живут в `std/net.h`).

**Degraded-контракт** (без исключений в C): жёсткая ошибка connect → `_done=true`
сразу в init, `_result._fd = -1`; операция на `fd < 0` (закрытый/упавший сокет) →
немедленный `_done` (EOF/failed); провал bind в `net.listen(port)` → `srv._fd = -1`,
`accept()` → done с fd = -1.

**Cb-форма** `net.listen(port, handler)`: сервер регистрируется в cb-реестре;
`tsc_net_wait()` принимает соединения в цикле, делает их неблокирующими и зовёт
`handler(&sock)` синхронно.

## Типы

```c
/* HTTP */
typedef struct { bool ok; int32_t status; String body; }          TscResponse;
typedef struct { String url; String method; String body; }         TscRequest;
typedef struct { String method; String body; }                     TscFetchOptions;
typedef struct { bool _done; struct { bool ok; TscResponse value; } _result; } TscFetchAwaitable;

/* TCP Socket */
typedef struct { int32_t _fd; }                                    TscSocket;
/* #338: connect паркует fd при EINPROGRESS; _addr — разрешённый адрес для
 * completion-проверки через select + SO_ERROR. */
typedef struct {
    bool _done; TscSocket _result;
    bool _in_progress; int32_t _fd; struct sockaddr_in _addr;
} TscConnectAwaitable;
/* #338: инкрементальный send — _sock/_data/_off в структуре, poll продвигает _off. */
typedef struct {
    bool _done; TscSocket _sock; String _data;
    size_t _off; bool _failed;
} TscSocketWriteAwaitable;
/* #338: инкрементальное чтение — _buf/_len/_cap копятся до '\n' или EOF;
 * контракт io.h: EOF до первого байта → null. */
typedef struct {
    bool _done; String _result; bool _eof;
    TscSocket _sock; char *_buf; size_t _len; size_t _cap;
} TscSocketReadLineAwaitable;
typedef struct { bool _done; String _result; }                     TscSocketReadAllAwaitable;
typedef struct { bool _done; TscSocket _result; int32_t _listen_fd; } TscServerAcceptAwaitable;

/* UDP */
typedef struct { int32_t _fd; }                                    TscUdpSocket;
typedef struct { bool _done; }                                     TscUdpBindAwaitable;
typedef struct { bool _done; }                                     TscUdpSendAwaitable;
typedef struct {
    uint8_t *data; size_t length;
    String   addr; int32_t port;
} TscUdpPacket;
typedef struct { bool _done; TscUdpPacket _result; }               TscUdpReceiveAwaitable;

/* TCP Server */
typedef struct { int32_t _fd; }                                    TscTcpServer;
typedef struct { bool _done; }                                     TscServerListenAwaitable;

/* HTTP Server */
typedef void (*TscRouteHandler)(TscRequest *req, TscResponse *res);
typedef struct { int32_t port; }                                   TscHttpServer;

/* Wait-set (#338) */
typedef struct { int32_t fd; bool want_write; } _tsc_wait_ent;      /* TSC_NET_WAIT_MAX = 64 */
typedef struct { int32_t fd; void (*handler)(TscSocket *); } _tsc_cb_server; /* TSC_NET_CB_MAX = 4 */
```

## Функции

| TSClang | C-функция | Статус |
|---------|-----------|--------|
| `await fetch(url)` | `tsc_fetch_async(url, NULL)` / `tsc_fetch_poll` | ✓ (стаб) |
| `await fetch(url, opts)` | `tsc_fetch_async(url, &opts)` / `tsc_fetch_poll` | ✓ (стаб) |
| `await net.connect(host, port)` | `tsc_net_connect_async(host, port)` / `tsc_net_connect_poll` | ✓ |
| `sock.close()` | `tsc_socket_close(&sock)` | ✓ |
| `await sock.write(data)` | `tsc_socket_write_async(&sock, data)` / `tsc_socket_write_poll` | ✓ |
| `await sock.readLine()` | `tsc_socket_readline_async(&sock)` / `tsc_socket_readline_poll` / `tsc_socket_readline_take` → `opt_String` (null = EOF до байта) | ✓ |
| `await sock.readAll()` | `tsc_socket_readall_async(&sock)` / `tsc_socket_readall_poll` | ✓ (блокирующий) |
| `net.listen(port)` → accept-форма | `tsc_net_server_open(port)` → `TscTcpServer` | ✓ (#338) |
| `await srv.accept()` | `tsc_server_accept_async(&srv)` / `tsc_server_accept_poll` | ✓ (#338) |
| `srv.close()` | `tsc_server_close(&srv)` | ✓ (#338) |
| `net.listen(port, h)` → cb-форма | `tsc_net_listen(port, h)` — accept-pump внутри `tsc_net_wait()` | ✓ |
| `new HttpServer(port)` | `tsc_http_server_create(port)` | ✓ (стаб) |
| `server.get(path, h)` | `tsc_http_server_get(&s, path, h)` | ✓ (стаб) |
| `server.post(path, h)` | `tsc_http_server_post(&s, path, h)` | ✓ (стаб) |
| `server.listen()` | `tsc_http_server_listen(&s)` | ✓ (стаб) |
| `res.text(body)` | `tsc_response_text(&res, body)` | ✓ (стаб) |
| `res.json(body)` | `tsc_response_json(&res, body)` | ✓ (стаб) |
| `req.param(key)` | `tsc_request_param(&req, key)` | ✓ |
| `new UDPSocket()` | `tsc_udp_create()` | ✓ |
| `await udp.bind(port)` | `tsc_udp_bind_async(&udp, port)` / `tsc_udp_bind_poll` | ✓ |
| `await udp.send(addr, port, data)` | `tsc_udp_send_async(&udp, addr, port, data.data, data.length)` / `tsc_udp_send_poll` | ✓ |
| `await udp.receive()` | `tsc_udp_receive_async(&udp)` / `tsc_udp_receive_poll` | ✓ (блокирующий) |

## Реализация

- `tsc_net_connect_async`: `inet_pton` fast-path → sync `getaddrinfo` fallback → неблокирующий `connect`; `== 0` → done сразу; `EINPROGRESS` → парк want_write; жёсткий провал → done c `_fd = -1`. Poll: 0-таймаут `select` writable → `SO_ERROR` → done.
- `tsc_socket_write_async`: fast-path первый `send` (обычно влезает целиком → done в init); poll — инкрементальный `send` по `_off`; `EWOULDBLOCK` → парк; EPIPE → `_failed`, done.
- `tsc_socket_readline_async`: heap-буфер 128; poll — цикл `recv` со сканом на `'\n'` (strip `'\r'`); `n == 0` → EOF (пустой буфер → null, накопленное → последняя строка).
- `tsc_net_server_open`: socket + `SO_REUSEADDR` + bind (`INADDR_LOOPBACK`) + listen(16) + nonblock.
- `tsc_net_wait()`: `select(maxfd+1, rf, wf, NULL, {0, 10000})` → пробуждение припаркованных poll'ов + accept-pump cb-серверов.
- HTTP сервер / fetch — стабы (реализация — будущая работа).
- UDP: `socket(SOCK_DGRAM)`, `bind`, `sendto` (instant), `recvfrom` (блокирующий в poll).

## Ограничения (документировано)

- DNS `getaddrinfo` — синхронный (парковки нет)
- IPv4 only
- `sock.readAll()` и `udp.receive()` — блокирующие poll'ы (мультиплексируются только connect/write/readLine/accept)
- `fetch` / `HttpServer` / WebSocket — стабы
- Win32: `FD_SETSIZE = 64` — предел одновременных fd в wait-set; nfds в `select` игнорируется
- `await` внутри if-ветки не поддержан — E415 (slicing не реализован; обходной приём — вынести await из ветки)

## Тесты

| Тест | Файл | Статус |
|------|------|--------|
| fetch-get | `test/cases/14-stdlib/net/fetch-get` | ✓ проходит |
| fetch-post | `test/cases/14-stdlib/net/fetch-post` | ✓ проходит |
| response-props | `test/cases/14-stdlib/net/response-props` | ✓ проходит |
| request-props | `test/cases/14-stdlib/net/request-props` | ✓ проходит |
| http-server | `test/cases/14-stdlib/net/http-server` | ✓ проходит |
| server-routes | `test/cases/14-stdlib/net/server-routes` | ✓ проходит |
| tcp-connect | `test/cases/14-stdlib/net/tcp-connect` | ✓ проходит |
| tcp-server | `test/cases/14-stdlib/net/tcp-server` | ✓ проходит |
| socket-write | `test/cases/14-stdlib/net/socket-write` | ✓ проходит |
| socket-readline | `test/cases/14-stdlib/net/socket-readline` | ✓ проходит |
| udp-socket | `test/cases/14-stdlib/net/udp-socket` | ✓ проходит |
| err-net-embedded | `test/cases/14-stdlib/net/err-net-embedded` | ✓ проходит |
| echo-server [R] | `test/cases/14-stdlib/net/echo-server` | ✓ проходит (#338: 2 клиента конкурентно, дедлок-детект — на блокирующих poll'ах программа не завершается) |
