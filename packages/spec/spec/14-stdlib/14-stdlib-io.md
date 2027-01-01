# TSClang — std/io: реализация

> Spec status: unverified · #205 → фазы 3–4 (#326–#327), фаза 8 (#331)

> Детальная спецификация реализации `std/io`.
> Реализовано.

## Зависимости

- Desktop: POSIX `read`/`write` на fds 0/1/2 (Win32: `_read`/`_write`) — синхронные вызовы внутри инкрементальных poll
- AVR (`TSC_CONSOLE_UART`): USART0 (`UCSR0A`/`UDR0`)
- ARM (`TSC_CONSOLE_UART`): semihosting `SYS_WRITE`/`SYS_READC` (BKPT 0xAB)
- libuv НЕ используется: async = инкрементальные poll поверх блокирующих транспортов

## Типы

`process.std*` — настоящие vtable-потоки (фаза 4, `std/io.h`):

```c
typedef struct { size_t (*read)(void *self, uint8_t *buf, size_t len); } Reader_vtable;
typedef struct { void *self; const Reader_vtable *vtable; } Reader;
/* Writer симметрично */

static inline Reader tsc_stdin(void);    /* self = (void*)(intptr_t)fd */
static inline Writer tsc_stdout(void);
static inline Writer tsc_stderr(void);
```

Awaitable'ы несут собственное состояние прогресса — init НЕ делает I/O, каждый
poll продвигает передачу ровно одним вызовом vtable (чанком):

```c
typedef struct {   /* pipe: chunk buffer прямо в структуре (64 AVR / 4096 desktop) */
    bool _done; Reader _r; Writer _w; size_t _off, _pending; uint8_t _tmp[N];
} TscPipeAwaitable;
typedef struct { bool _done; Array_u8 _result; Reader _r; } TscReadAllAwaitable;
typedef struct { bool _done; Writer _w; const uint8_t *_buf; size_t _len, _pos; } TscWriteAllAwaitable;
typedef struct { bool _done; String _result; bool _eof; Reader _r; char *_acc; size_t _cap, _len; } TscReadLineAwaitable;
typedef struct { bool _done; Writer _w; String _s; size_t _pos; } TscWriteStrAwaitable;
```

## Функции

| TSClang | C-функция | Возвращает | Примечание |
|---------|-----------|-----------|-----------|
| `process.stdin` | `tsc_stdin()` | `Reader` | транспорт по платформе |
| `process.stdout` | `tsc_stdout()` | `Writer` | — |
| `process.stderr` | `tsc_stderr()` | `Writer` | — |
| `await pipe(r, w)` | `tsc_pipe_async(r, w)` / `tsc_pipe_poll` | `TscPipeAwaitable` | чанк: write → read |
| `await readAll(r)` | `tsc_read_all_async(r)` / `tsc_read_all_poll` | `TscReadAllAwaitable` | heap buf, рост x2 |
| `await writeAll(w, bytes)` | `tsc_write_all_async(w, buf, len)` / `tsc_write_all_poll` | `TscWriteAllAwaitable` | прогресс `_pos` |
| `await reader.readLine()` | `tsc_read_line_async(r)` / `tsc_read_line_poll` / `tsc_read_line_take` | `TscReadLineAwaitable` → `opt_String` | побайтово до `\n`; take сворачивает `_eof` в optional |
| `await writer.write(s)` | `tsc_write_str_async(w, s)` / `tsc_write_str_poll` | `TscWriteStrAwaitable` | flash-строки побайтово |
| `r.read(buf)` / `w.write(s)` (sync) | vtable напрямую | `size_t` / … | без await, стековые |

## Poll-семантика (фаза 8, #331)

- **init не выполняет I/O** — только подготовка состояния (malloc буфера, копирование аргументов).
- **poll = один вызов vtable**: `read_line` читает 1 байт, `read_all` — один read в хвост буфера (с ростом x2 при заполнении), `write_all`/`write_str` — один write, `pipe` — write-чанк, если предыдущий не дописан, иначе read-чанк.
- `_done` выставляется при завершении передачи (EOF или весь буфер записан).
- **Ограничение (документировано):** poll блокируется до доступности данных на блокирующих транспортах (desktop fds, AVR UART). Кооперативность — между чанками: state machine получает управление после каждого чанка. Неблокирующее мультиплексирование через `select` реализовано для **net-сокетов** (#338, wait-set + драйверный хук в `std/net.h`); io-транспорты (fds, UART) остаются блокирующими — у терминальных fds нет not-ready состояния.
- AVR UART `read`: блокируется до первого байта, затем отдаёт готовое — EOF на AVR нет.
- Результат `readLine`: `opt_String` (`string | null`, null = EOF до первого байта). Кодген извлекает его через `tsc_read_line_take` (сворачивает флаг `_eof` в optional), пользовательский код проверяет `if (line == null)` — else-ветка сужает до `String`. Пустая строка из потока (`"\n\n"`) — легальное значение, отличное от EOF.

## Ограничения платформ

```
process.stdin / stdout / stderr → ✅ os-таргеты + console_uart (AVR USART0, ARM semihosting)
                                  ❌ retro без UART (nes, genesis), wasm → error[E300]
readAll / readLine               → требуют heap (malloc) — недоступны на static-аллокаторе
read(buf) / write(s) (sync)      → ✅ везде, где есть транспорт (стековые)
```

## Тесты

| Тест | Файл | Вид |
|------|------|-----|
| stdin/stdout/stderr (кодоген) | `test/cases/14-stdlib/io/stdin`, `stdout`, `stderr` | [F] |
| Reader/Writer vtable | `test/cases/14-stdlib/io/reader-interface`, `writer-interface` | [F] |
| Reader как параметр (stdin в функцию) | `test/cases/14-stdlib/io/accept-reader` | [R] + stdin.txt |
| pipe | `test/cases/14-stdlib/io/pipe` | [R] + stdin.txt |
| pipe многострочный (несколько чанков) | `test/cases/14-stdlib/io/pipe-multiline` | [R] + stdin.txt |
| pipe 16KB (4 чанка по 4096) | `test/cases/14-stdlib/io/pipe-big` | [R] + stdin.txt |
| readAll | `test/cases/14-stdlib/io/read-all` | [R] + stdin.txt |
| writeAll | `test/cases/14-stdlib/io/write-all` | [R] |
| readLine | `test/cases/14-stdlib/io/read-line` | [R] + stdin.txt |
| readLine EOF (null = конец ввода) | `test/cases/14-stdlib/io/read-line-eof` | [R] + stdin.txt |
| write (str) | `test/cases/14-stdlib/io/write-str` | [R] |
| bind stdout | `test/cases/14-stdlib/io/bind-process-stdout` | [R] |
| sync write | `test/cases/14-stdlib/io/write-sync` | [R] |
| err-stdin-embedded (nes) | `test/cases/14-stdlib/io/err-stdin-embedded` | [E] E300 |
