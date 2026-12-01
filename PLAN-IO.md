# План-отчет: ввод-вывод TSClang на потоках

> **Статус:** черновик для обсуждения. Все факты «как сейчас» проверены по коду (декабрь 2026, ветка `develop`). Все примеры «как будет» — целевой дизайн, согласованный с утверждённым планом рефакторинга. После утверждения документа реализация идёт эпиком по фазам главы 8.

---

## 0. TL;DR

**Тезис.** Ввод-вывод TSClang обязан стоять на **потоках** (байтовые `Reader`/`Writer`), а `console` и `process.std*` — быть сахаром над ними. Сегодня всё наоборот: `console.log` компилируется в прямой вызов C `printf`, ввод прибит к POSIX fd и запрещён на embedded, а на nes/genesis/spectrum вывод идёт «в никуда».

**Что делаем.** Три слоя: байтовые потоки → текст/форматирование → фасады (`console`, `process`). `console.log(...)` будет компилироваться в вызовы типизированного семейства `tsc_out_*`, которые пишут через **глобальный указатель на Writer** — дефолт задаёт платформа (desktop: stdout; AVR: UART; wasm: `env.log`), программу можно перенацелить (`console.bind(lcd)`). printf остаётся user-API в `std/libc` и деталью реализации desktop-рантайма — язык больше не зависит от C stdio.

**Что это даёт.** Штатная отладка AVR по UART **в обе стороны** (сегодня UART write-only), вывод и ввод на любые устройства своими реализациями потоков (LCD, матричная клавиатура кассы, геймпад), один и тот же код I/O на всех платформах (П1), фундамент под события (`KeyEvent`/`EventReader`), и — попутно — закрывается пачка найденных багов (объект в `console.log` → невалидный C; спека ссылается на несуществующие API; arm-профиль заявляет console без реализации).

---

## 1. Зачем: что не так сегодня

### 1.1. Вывод прибит к printf

Весь вывод языка проходит через одну функцию кодгена — `consoleCall()` в `packages/compiler/src/compiler/codegen/calls/console.ts` (~340 строк). Она собирает форматную строку на этапе компиляции и эмитит **один вызов C `printf`** (или `fprintf(stderr, …)` для `error/warn/debug`):

```ts
// packages/tests/test/cases/14-stdlib/console/log-multi-args/input.tsc
console.log("count:", 3)
```

```c
// expected.c — как сегодня (desktop)
printf("count: %s\n", tsc_dtoa(3.0));
```

Язык структурно привязан к C stdio: платформенная адаптация — не в компиляторе и не в архитектуре, а в `#define` и `#ifdef` C-рантайма:

- **AVR** — stdout/stderr перенаправляются в UART через `fdev_setup_stream` (`runtime.h:638-647`), строки идут отдельным `tsc_print_str` с `pgm_read_byte`, потому что `printf("%s")` не умеет PROGMEM (`runtime.h:648-661`). Реальный вид эмиссии на AVR:

  ```c
  // packages/tests/test/cases/14-stdlib/console-avr/log-multi/expected.c (сегодня)
  printf("x= %ld ", (long)x);
  tsc_print_str(s);
  printf("\n");
  tsc_string_release(s);
  ```

  Один `console.log` — **три разных механизма вывода** в пяти строках C.
- **wasm** — `#define printf(...)` в `runtime_wasm.h` разворачивается в `snprintf` в 512-байтный буфер → `_wasm_log` (JS-импорт `env.log`).
- **nes/genesis/spectrum** — printf компилируется, но вывод **идёт никуда**: их runtime-заголовки (`runtime_nes.h`, `runtime_genesis.h`, `runtime_spectrum.h`) существуют, но ни один профиль не задаёт `runtimeHeader` — все тесты включают просто `runtime.h`. Спека фиксирует: «console_uart: false → printf компилируется, но вывод никуда не идёт» (`13-platform-capabilities.md:164-165`).
- **arm** — профиль ставит `console_uart: true, console_baud: 115200` (`packages/compiler/src/profiles/arm/index.d.tsc:12-13`), но реализация в `runtime.h` обёрнута в `#ifdef __AVR__`: на arm дефайн есть, кода нет, `_tsc_console_init() {}` пустая (`runtime.h:662-663`). Capability без реализации.

### 1.2. Ввод: два несвязанных мира, фейковый async, мёртвые API в спеке

- **`process.stdin` и интерфейс `Reader` не связаны.** `process.stdin` — это fd-обёртка `TscReader { int32_t _fd; }` (`runtime/std/io.h:23-34`, тип в `codegen/types/infer.ts:74`). Интерфейс `Reader` — vtable `{ void *self; const Reader_vtable *vtable; }`, эмитится кодгеном при импорте (`stdlib-registry.ts:232-264`). **Моста нет**: `process.stdin` нельзя передать в функцию, принимающую `Reader`. При этом спека утверждает «process.stdin реализует Reader» (`14-stdlib/14-stdlib.md:640-661`) — документация расходится с реальностью.
- **Весь «async»-ввод — фикция.** `tsc_read_line_async`, `tsc_read_all_async`, `tsc_pipe_async` и компания (`runtime/std/io.h:83-116`) делают всю работу блокирующе в init-функции; парный `*_poll` лишь ставит `_done = true`. Неблокирующего ввода нет ни на одной платформе. Спека при этом декларирует libuv `uv_read_start` (`14-stdlib-io.md`).
- **Спека ссылается на несуществующие API.** Примеры с `keyboard.read()` / `keyboard.available()` (`11-concurrency.md:942`, `13-build.md:1819`, `14-stdlib.md:1949`) и `UART.readByte()` (`10-async.md:1075+`) не компилируются — этих идентификаторов нет ни в компиляторе, ни в рантайме. `analogRead` заявлен в `14-stdlib-avr.md:43`, отсутствует в `_AVR_FUNC_MAP` (`stdlib-registry.ts:126-133`).
- **Событийного уровня нет вообще.** `EventReader` и `KeyEvent` — ноль вхождений во всём проекте. Паттерн «ISR + кольцевой буфер» задокументирован (`10-async.md:1075+`), но на несуществующем API.
- **Embedded-ввод — только сырые примитивы без потока над ними.** На AVR есть `serialRead`/`serialAvailable`/`digitalRead`/`ADC.read` (`stdlib-registry.ts:126-137`), но `process.stdin` даёт E300 (`codegen/expr/dispatch.ts:135-138`) — гейт по `os:false`, в каталоге capability **про ввод нет ни одного пункта**.
- **wasm ввода не имеет вообще** (импорты только `env.log`, `env.random_seed`, `env.time_now` — `runtime_wasm.h:19,77,88`), и `std/io` на wasm запрещён.
- **Тестовый корпус ввод не исполняет:** все 11 кейсов `14-stdlib/io/` — [F]-класс (сравнение кодогена без запуска, `runner.ts:168`); раннер не умеет подавать данные в stdin.

### 1.3. Матрица «таргет → вывод / ввод / console» (как сегодня)

| Таргет | Вывод | Ввод | console |
|---|---|---|---|
| desktop, ios, android, wasm32 | `printf` → stdio | `process.stdin` (fd) + «async»-обёртки + синхронный `Reader.read` (vtable) | полный |
| wasm | `printf` → `#define` → `env.log` | нет (`std/io` запрещён) | лог работает |
| avr, avr-coop, avr-heap | `printf` + `tsc_print_str` → UART (`fdev_setup_stream`, **write-only**) | `serialRead`/`serialAvailable` (busy-wait); `process.stdin` → **E300** | работает (simavr) |
| arm | заявлен `console_uart` — **реализации нет** | нет | сломан |
| nes | `printf` **в никуда**; `runtime_nes.h` мёртв | нет (в C есть `readJoy1/2` — `runtime_nes.h:87-96`, экспорта в язык нет) | мёртв |
| genesis | `printf` в никуда; `runtime_genesis.h` мёртв (`tsc_log`→kprintf только при `-DSGDK`) | нет | мёртв |
| spectrum | `printf` в никуда; `runtime_spectrum.h` мёртв | нет | мёртв |
| dos, ps2 | `printf` | `os:false` → `process.stdin` **E300** | printf |

Ключевая деталь AVR: `FDEV_SETUP_STREAM(_tsc_uart_putchar, NULL, _FDEV_SETUP_WRITE)` — read-callback **NULL** (`runtime.h:638`). Приёмник UART включается (`UCSR0B = RXEN0|TXEN0`, `runtime.h:639-647`), но ни одна функция рантайма его не читает. Функции `_tsc_uart_getchar` не существует. UART — одноногий.

### 1.4. Следствия: почему этим нельзя отлаживать baremetal

Исходный аргумент: *«когда я думаю об AVR и бареметал, сразу возникает вопрос — а что будет читать инпут и куда будет выводить принт»*. Разворачиваем его в четыре следствия:

1. **Нет канала.** Вывод либо привязан к desktop-абстракции (printf), либо физически отсутствует (retro «в никуда»). Разработчик NES не может сделать `console.log` даже в эмулятор.
2. **Нет обратного канала.** UART на AVR write-only — интерактивная отладка («введи `status` — получи ответ») архитектурно невозможна, хотя нога RX уже включена.
3. **Нет моста между слоями.** Свое устройство нельзя подключить ни к console, ни к `readLine`: `process.stdin` ≠ `Reader`, у console вообще нет точки подключения.
4. **Нет событийного уровня.** Клавиатура кассы, пульт диспетчерской, геймпад — всё это «события с опросом/прерыванием», а в языке нет ни типа события, ни очереди под него. Спека предлагает писать кольцевой буфер руками на несуществующем API.

Это та же категория «детских болячек» базы, что number-типы и Ref/Mut на примитивах: чинить сейчас, пока наросло «всего» ~1350 expected.c, а не 5000.

---

## 2. Почему потоки — правильная база

### 2.1. Тезис

**I/O = потоки. Всё остальное — сахар.**

Байтовый поток — минимальная универсальная абстракция: «дай байты» / «прими байты». Из неё собирается всё: текст (кодировка + `\n`), форматирование чисел, строки ввода, события клавиш (байты → ANSI-последовательность → `KeyEvent`), файлы, сеть. И наоборот: любое устройство, которое умеет отдавать/принимать байты (или «нажатия»), можно завернуть в поток — и весь верхний стек языка начинает работать с ним бесплатно.

Платформа отвечает ровно на один вопрос: **«какой поток по умолчанию?»**

| Платформа | stdout по умолчанию | stdin по умолчанию |
|---|---|---|
| desktop/ios/android/wasm32 | fd 1 (через FILE*) | fd 0 |
| AVR (+`console_uart`) | UART TX | **UART RX** (новое — нога уже включена) |
| wasm | `env.log` | нет (расширяемо импортом) |
| nes | честный no-op (документированный) — опционально платформенный канал | — |
| genesis | SGDK `kprintf` при наличии SGDK, иначе no-op | — |
| spectrum | z88dk `printf` при наличии z88dk, иначе no-op | — |

### 2.2. Ответы на исходные вопросы

- **«Что будет читать инпут и куда выводить принт на AVR?»** — Поток по умолчанию. На AVR это UART: TX — вывод, RX — ввод. Не экран, не printf — поток. Экран без текстового режима — это просто другой Writer, напишешь, когда понадобится.
- **«Завернуть console.log и другие методы в тот же поток вывода, без всякого принта?»** — Да, ровно так. С одним инженерным уточнением: `console.log` компилируется не в вызов метода потока, а в типизированные хелперы `tsc_out_*`, которые внутри пишут в глобальный поток. Так генерируемый C остаётся плоским и читаемым, а вся диспетчеризация спрятана в рантайме (как `FILE*` внутри stdio).
- **«Если взять process как на ноде — консоль оставить в покое?»** — Да. `console` остаётся эргономичным фасадом (П2: TS-совместимость), `process.std*` — каноническими ручками потоков. Прецедент — Node: там `console` тоже сахар, а ретаргет делается явным (`new Console({stdout})`). Наш аналог — `console.bind(writer)`.
- **«setRawMode — символы или коды? Раскладка, системные клавиши, кастомные клавиатуры?»** — Два уровня (подробно в гл. 6): сырой уровень даёт **физические, layout-независимые коды** (`KeyA` — это клавиша на позиции A, независимо от раскладки ОС), текстовый уровень даёт **символы** по текущей раскладке. Системные клавиши и модификаторы — первый уровень. Кастомная клавиатура (матрица кассы) просто эмитит те же `KeyEvent` со своими кодами — приложение не отличает её от «настоящей».
- **«Драйвера матричных клавиатур на моём ЯП?»** — Да, это прямая цель: `@isr` + `Channel<KeyEvent>` (SPSC, уже есть в языке) + `EventReader`. Драйвер на TSC, приложение на TSC, C не пишем (пример в гл. 6.4).

### 2.3. Что это даст (сводка)

1. **Отладка baremetal становится штатной.** `console.log` на AVR работает без printf; по тому же UART можно **слать команды в прошивку** и получать ответы — интерактивная сессия в `pio device monitor` / `screen`.
2. **Своё устройство = свой поток.** LCD, SWO-логгер, кассовая клавиатура, второй UART — реализуешь `Writer`/`Reader` на TSC, и console/readLine/форматирование работают с ним.
3. **Один код I/O на всех платформах (П1).** `console.log` больше не «printf, если повезло»: платформа — это дефолтный поток внутри рантайма, а не ветка в эмиссии.
4. **Читаемый и стабильный C.** Эмиссия `console.*` перестаёт зависеть от платформы (сегодня desktop и AVR дают разный C для одного `.tsc`); платформенные различия уходят в рантайм.
5. **AVR: минус зависимость от printf.** Прямой вывод байтом в UDR0 — меньше флеш (avr-libc-машинерия printf не нужна для console), и это делает легитимным путь из книги `00.5.4-avr-no-printf.md` по умолчанию.
6. **Фундамент под события и драйверы.** `KeyEvent`/`EventReader` — на существующем SPSC `Channel<T>`, без нового механизма.
7. **Спека перестаёт врать.** «process.stdin реализует Reader» становится правдой; фантомные `keyboard.read()` либо реализуются, либо вычищаются.

---

## 3. Сравнение с другими языками

### 3.1. C — stdio

**Что у них.** `FILE*` — полный поток с vtable (read/write/seek/buffering), `stdout/stdin/stderr` — глобальные ручки, `printf` — форматтер над потоком, `fopencookie`/`freopen` — ретаргет. Это **доказанный 50-летним стажем дизайн: потоки ниже сахара**.

**Что не так.** Форматная строка парсится в рантайме (на AVR тянет тяжёлую машинерию avr-libc) и не типобезопасна (`%d` против `long` — классика UB). Ввод «без терминальной строки» — вне стандарта: conio `getch` непортируем, POSIX termios — свой мир.

**Что берём (П3).** Поток как vtable-структуру — наш `Writer` это `FILE*` без seek/буферизации (минимум для static-профилей). Глобальные ручки-указатели. **Что не берём** — рантайм-парсинг форматов: у нас компилятор уже строит форматение на этапе компиляции (это сохраняется — просто результатом становятся типизированные вызовы, а не строка формата).

### 3.2. C++ — iostreams

**Что у них.** Типобезопасный `cout << x`, перегрузка `operator<<` для своих типов, глобальные `cin/cout/cerr` с привязкой (`tie`).

**Что не так.** Локали, виртуальные иерархии, раздувание бинарника — на embedded iostreams фактически запрещены практикой. Тонны поведения, которое нельзя ни увидеть, ни отключить.

**Что берём.** Идею типизированного вывода значений (каждый тип печатается своим путём — таблица типов в `console.ts` уже так работает). **Что не берём** — иерархию и локали: наш слой форматирования — набор чистых C-функций.

### 3.3. Rust — std::io и embedded

**Что у них.** Трейты `Read`/`Write` — та же база, что мы предлагаем. `println!` — макро с компайл-тайм-разбором формата (типобезопасно, без рантайм-парсера — как у нас). На embedded: `core::fmt`, `embedded-hal` (serial как `Read`/`Write` над регистрами), и — ключевой инсайт — **defmt/RTT**: отладочный вывод как первоклассный концепт с отдельным транспортом (сегмент памяти, который читает отладчик через SWD), форматирование на хосте.

**Что берём.** Трейтовую семантику наших интерфейсов (`Reader`/`Writer` — уже «как dyn Trait»). И главный урок defmt: **отладочный канал — это не «stdout, если повезло», а явная концепция с транспортом, который выбирает платформа.** Наш `console` = этот канал; дефолтный транспорт — свой у каждого профиля. **Что не берём** — сложность макро-системы: наш форматер уже в компиляторе.

### 3.4. TS/Node — process и console

**Что у них.** `process.stdout/stderr` — Writable-стримы; `console` — глобальный фасад над ними; `new Console({stdout, stderr})` — ретаргет; `readline.createInterface` — строки ввода; `stdin.setRawMode(true)` + события `keypress` — сырой ввод с декодированием в `{sequence, name, ctrl, ...}`.

**Что берём.** Точную послойную модель: console-фасад + process-ручки + readline-слой + raw-режим с событиями клавиш. Node `keypress` — прямой прототип нашего `KeyEvent`. **Что не берём** — событийную петлю как обязательное условие ввода: на AVR поток читается блокирующе или из канала, наполненного ISR-ом.

### 3.5. Сводная таблица

| Аспект | C stdio | C++ iostream | Rust (+embedded) | Node | **TSClang сейчас** | **TSClang цель** |
|---|---|---|---|---|---|---|
| База I/O | `FILE*` | streambuf | трейты `Read`/`Write` | Writable-стримы | **printf напрямую** | `Reader`/`Writer` vtable |
| Сахар | `printf` fmt | `cout <<` | `println!` | `console.log` | `console.log` → printf | `console` → `tsc_out_*` → поток |
| Типобезопасность формата | нет | да | да | динамическая | компайл-тайм (fmt) | компайл-тайм (типизированные вызовы) |
| Ретаргет вывода | `freopen`/cookie | `rdbuf` | свой impl `Write` | `new Console({stdout})` | **нет** | `console.bind(w)` |
| Ввод без терминала | conio (непортируем) | нет стандарта | крэйты/hal | `setRawMode` + события | **E300 на embedded** | `InStream` везде + `KeyEvent` |
| Отладка baremetal | UART руками | — | defmt/RTT | — | printf «в никуда» на retro | дефолтный поток per-target |

---

## 4. Целевая архитектура

### 4.1. Три слоя

```
┌─────────────────────────────────────────────────────────────────┐
│ L2  ФАСАДЫ                                                       │
│     console.log/error/warn/…  ·  process.stdin/stdout/stderr     │
│     эргономика TS, ретаргет console.bind(w)                     │
├─────────────────────────────────────────────────────────────────┤
│ L1  ТЕКСТ И СОБЫТИЯ                                              │
│     форматирование чисел (tsc_dtoa, tsc_dec_dtoa — переиспользуем)│
│     readLine (\n) · ANSI-decode → KeyEvent · раскладка → char   │
├─────────────────────────────────────────────────────────────────┤
│ L0  БАЙТОВЫЕ ПОТОКИ                                              │
│     Reader { read(buf) }   Writer { write(buf), flush() }       │
│     vtable, как существующие в std/io — повышаем до ядра         │
│     дефолты: fd │ UART(↕) │ env.log │ платформенный │ ЮЗЕРСКИЕ   │
└─────────────────────────────────────────────────────────────────┘
```

Правило зависимостей: строго вниз. L2 не знает, что такое fd/UDR0/PROGMEM; L0 не знает, что такое число или клавиша.

### 4.2. Слой 0: байтовые потоки

Языковая поверхность (сверяется с существующей `14-stdlib.md:640-661` в фазе 4):

```ts
interface Writer {
  write(buf: u8[]): u32;        // сколько байтов запислено
  writeStr(s: string): u32;
  flush(): void;
}
interface Reader {
  read(buf: u8[]): u32 | null;  // null — EOF
  readLine(): string | null;    // \n отсекается; null — EOF
}
```

C-представление — то, что сегодня эмитит `_handleStdIo` (`stdlib-registry.ts:240-257`), без изменений:

```c
typedef struct Writer_vtable {
    size_t (*write)(void *self, const uint8_t *buf, size_t len);
    void   (*flush)(void *self);
} Writer_vtable;
typedef struct Writer { void *self; const Writer_vtable *vtable; } Writer;
```

Это лёгкие статические структуры: на AVR writer — это `{ self: 0, vtable: &uart_wv }` в.flash, никакого heap. Интерфейс уже доступен в языке (кейс `14-stdlib/io/reader-interface`); рефакторинг убирает desktop-ограничение `std/io` и делает потоки ядром.

**Дефолтные потоки платформ** — где живёт вся платформенная специфика (сегодня она размазана по `#ifdef` вокруг printf):

```c
// desktop (runtime.h): FILE*-backed writer
static size_t _tsc_file_write(void *self, const uint8_t *buf, size_t len) {
    return fwrite(buf, 1, len, (FILE *)self);
}
static const Writer_vtable _tsc_file_wv = { _tsc_file_write, _tsc_file_flush };
static const Writer _tsc_stdout_w = { (void *)stdout, &_tsc_file_wv };

// avr (TSC_CONSOLE_UART): UART writer/reader, байтом в UDR0 — без printf
static size_t _tsc_uart_write(void *self, const uint8_t *buf, size_t len) {
    (void)self;
    for (size_t i = 0; i < len; i++) _tsc_uart_putc(buf[i]); // \n→\r\n внутри
    return len;
}
static size_t _tsc_uart_read(void *self, uint8_t *buf, size_t len) {
    size_t i = 0;
    while (i < len) {
        while (!(UCSR0A & (1 << RXC0))) { }  // wait for RX byte
        buf[i++] = UDR0;                     // RX нога — впервые используется
    }
    return i;
}
```

**Юзерские потоки** — реализация интерфейса на TSC (пример LCD в гл. 5.4).

### 4.3. Слой 1: текст и форматирование

Переиспользуем существующие проверенные механизмы: `tsc_dtoa` (8 ротационных буферов, JS shortest round-trip, `runtime.h:1558-1565`), `tsc_dec_dtoa` для decimal (`:1571-1588`), конверсия целых — десятичная. Инвариант рефакторинга: **stdout байт-в-байт тот же**. Новый код слоя: `readLine` (уже есть `_tsc_read_line`, `io.h:57-78` — отвязываем от fd), ANSI-декодер клавиш (desktop), таблица раскладки (опционально на AVR — касса со своей раскладкой).

### 4.4. Слой 2: фасады

- **`process.stdin/stdout/stderr`** — ручки дефолтных потоков. После рефакторинга `process.stdin` **имеет тип `Reader`** — мост двух миров чинится: его можно передать в `consume(r: Reader)`. Гейт E300 заменяется с «`os:false`» на «у платформы есть дефолтный stdin» (desktop: fd; avr с `console_uart`: UART; иначе — E300 остаётся).
- **`console.*`** — форматтер над парой глобальных потоков (out + err) + таймеры (`tsc_console_time*` уже так устроены, `runtime.h:829-884` — прецедент хелперной эмиссии).

### 4.5. Ключевой механизм: `tsc_out_*` → глобальный Writer

`console.log(...)` компилируется в последовательность вызовов типизированного семейства; каждый хелпер пишет в текущий глобальный поток:

```c
// runtime.h — консольный сток: один указатель, дефолт задаёт платформа
extern const Writer *tsc_console_out;   // default: fd1 | UART | env.log | …
extern const Writer *tsc_console_err;

// семейство эмиссии (то, во что компилируется console.log)
void tsc_out_str(const char *lit);               // строковый литерал (rodata / PROGMEM)
void tsc_out_mem(const char *p, size_t len);     // байты в RAM: String.data и прочие буферы
void tsc_out_i32(int32_t v);   void tsc_out_u32(uint32_t v);
void tsc_out_i64(int64_t v);   void tsc_out_u64(uint64_t v);  // на avr — E201 как сегодня
void tsc_out_f64(double v);                      // tsc_dtoa внутри
void tsc_out_dec(int64_t raw, int32_t scale, int32_t dp); // tsc_dec_dtoa внутри
void tsc_out_bool(bool v);
void tsc_out_ch(char c);
// зеркальное семейство для stderr: tsc_err_str, tsc_err_i32, …

// ретаргет
void tsc_console_bind(const Writer *w);     // console.bind(w)
void tsc_console_bind_err(const Writer *w);

// реализация — плоская, без буферов
void tsc_out_str(const char *lit) {
    const Writer *w = tsc_console_out;
#ifdef __AVR__
    // литералы живут во flash: чанками через стек, heap не трогаем
    uint8_t chunk[16]; size_t n;
    while ((n = _tsc_pgm_chunk(chunk, &lit)) != 0)
        w->vtable->write(w->self, chunk, n);
#else
    w->vtable->write(w->self, (const uint8_t *)lit, strlen(lit));
#endif
}
void tsc_out_i32(int32_t v) {
    char buf[12]; size_t n = _tsc_fmt_i32(buf, v); // та же десятичная конверсия, что в %d сегодня
    const Writer *w = tsc_console_out;
    w->vtable->write(w->self, (uint8_t *)buf, n);
}
```

Свойства этой схемы:

- **Генерируемый C плоский и платформонезависимый** — один и тот же `.tsc` даёт одинаковые вызовы `tsc_out_*` для desktop и AVR (сегодня — разный C; см. гл. 5.1 против 5.3).
- **Индирекция — один указатель на вызов хелпера, внутри рантайма.** Это ровно то, как stdio устроен внутри (`FILE*`→vtable), только без рантайм-парсинга форматов. На desktop цена несущественна; на AVR это **дешевле** сегодняшнего printf.
- **Никаких weak symbols** (msvc-совместимость, П1): дефолт выбирается компайл-тайм по профилю, ретаргет — записью указателя в рантайме.
- **Буферизация** — забота Writer-а, не хелпера: FILE*-writer на desktop уже буферизован stdio; UART-writer пишет сразу; юзерский LCD-Writer решает сам.

### 4.6. Что не меняется

- `std/libc` passthrough: `printf` остаётся доступным как user-API на платформах с libc — язык просто перестаёт **сам** через него выражаться.
- Форматная семантика console: разделители-пробелы между аргументами, `\n` в конце, булевы как `true/false`, числа как сегодня (`expected.out` всех кейсов остаются валидными без правок).
- `std/avr`, `std/hal` — остаются сырыми примитивами; над ними появляются потоки, они не заменяются.

---

## 5. Примеры: сейчас vs потом

### 5.1. Простые значения (desktop)

```ts
console.log("count:", 3)
```

```c
// СЕЙЧАС (expected.c, кейс log-multi-args):
printf("count: %s\n", tsc_dtoa(3.0));

// БУДЕТ (целевая эмиссия):
tsc_out_str("count: ");
tsc_out_f64(3.0);
tsc_out_str("\n");
```

Замечание: литеральный `3` при `defaultNumber: f64` идёт через `tsc_dtoa` и сегодня, и потом — вывод байт-в-байт тот же (`count: 3`). Соседние литеральные куски мержатся в один вызов (здесь мержить нечего — между ними значение).

### 5.2. Типизированные значения (desktop)

```ts
let n: i32 = 42;
let ok: bool = true;
console.log("n =", n, ok);
console.warn("be careful");
```

```c
// СЕЙЧАС:
printf("n = %d %s\n", n, (ok) ? "true" : "false");
fprintf(stderr, "be careful\n");

// БУДЕТ:
tsc_out_str("n = ");
tsc_out_i32(n);
tsc_out_str(" ");
tsc_out_bool(ok);
tsc_out_str("\n");
tsc_err_str("be careful\n");
```

### 5.3. AVR: один механизм вместо трёх

```ts
let x: i32 = 42;
let s: string = "ok";
console.log("x=", x, s);
```

```c
// СЕЙЧАС (кейс console-avr/log-multi): printf + tsc_print_str + printf
printf("x= %ld ", (long)x);
tsc_print_str(s);
printf("\n");
tsc_string_release(s);

// БУДЕТ: та же эмиссия, что на desktop (платформа — внутри рантайма)
tsc_out_str("x= ");
tsc_out_i32(x);
tsc_out_str(" ");
tsc_out_mem(s.data, s.length);
tsc_out_str("\n");
tsc_string_release(s);
```

На AVR `tsc_out_str` читает литерал из PROGMEM чанками (как `tsc_print_str` сегодня), `tsc_out_mem` пишет из RAM, всё попадает в UART-writer байтом в UDR0. printf из цепочки console исчезает вовсе.

### 5.4. Свой Writer: вывод на LCD

```ts
import { Writer } from "std/io";

class LcdWriter implements Writer {
    // HD44780 16x2 на GPIO — для примера достаточно заглушки
    write(buf: u8[]): u32 {
        for (let i: u32 = 0; i < buf.length; i++) {
            lcdWriteByte(buf[i]);
        }
        return buf.length;
    }
    writeStr(s: string): u32 { return this.write(s.bytes()); }
    flush(): void { }
}

function main(): void {
    console.bind(new LcdWriter());
    console.log("Hello, LCD:", 42);   // те же слова — на экране дисплея
}
```

Сегодня это невозможно в принципе: у console нет точки подключения. После — `console.log` работает с любым устройством, которое умеет принимать байты. (Точный вид `string.bytes()`/API согласуется в фазе 4 — пример показывает суть.)

### 5.5. Отладка AVR по UART в обе стороны

Прошивка с дебаг-консолью — **тот же UART, что и `console.log`**:

```ts
import { process } from "std/io";   // после рефакторинга доступен и на avr

function main(): void {
    console.log("fw started, build 42");
    loop {
        const cmd = process.stdin.readLine();   // приходит по UART RX
        if (cmd == "status") {
            console.log("temp:", readTemp(), "uptime:", uptime());
        } else if (cmd == "reset") {
            resetCounters();
            console.log("counters reset");
        }
    }
}
```

На десктопе разработчика: `pio device monitor` (или `screen /dev/ttyUSB0 9600`) — печатаешь `status`, прошивка отвечает. Сегодня это невозможно: UART write-only, `process.stdin` на avr — E300.

---

## 6. Ввод с разных устройств

### 6.1. Стек ввода: три уровня

```
события:   KeyEvent { code, key, mods, down }   — EventReader (обёртка над Channel<T>)
текст:     readLine / посимвольный разбор       — Reader.readLine() (библиотечный уровень)
байты:     Reader.read(buf)                     — vtable, блокирующе или из буфера
```

Каждое устройство подключается на свой уровень:

| Устройство | Уровень входа | Как работает |
|---|---|---|
| Терминал desktop (строки) | текст | fd 0, буфер до `\n` |
| Терминал desktop (клавиши) | события | raw mode + ANSI-decode → `KeyEvent` |
| UART-консоль AVR | байты→текст | UART RX (дефолтный `process.stdin`) |
| Матричная клавиатура (касса/пульт) | события | свой драйвер на TSC: `@isr` опрос → `Channel<KeyEvent>` |
| Геймпад NES | события | `readJoy1()` в NMI → `Channel<KeyEvent>` (пилот, фаза 6) |
| Файл | байты→текст | `fs.readFile` / `Reader` над файлом (desktop) |
| Сокет | байты→текст | `sock.readLine()` — уже есть, вливается в ту же модель |

### 6.2. KeyEvent: коды против символов

Ответ на вопрос «setRawMode возвращает символы или коды?»: **оба, в разных полях**.

```ts
class KeyEvent {
    code: u16;       // физическая клавиша, layout-независима: KeyA, Digit1, Enter, Escape, ArrowUp, F1…
    key: char | null; // символ по текущей раскладке; null для непечатаемых (Enter, стрелки…)
    mods: u8;        // битовая маска: Ctrl=1, Shift=2, Alt=4, Gui=8
    down: bool;      // нажатие/отпускание
}
```

- **Привязка к раскладке не нужна** → работаешь с `code`: игры, горячие клавиши, пульты.
- **Нужен текст** → работаешь с `key`: поля ввода, чат.
- **Системные/модификаторные** клавиши живут в `mods` + кодах первого уровня.
- **Кастомная клавиатура** (матрица кассы) эмитит `KeyEvent` со своими кодами (или мапит позиции в стандартные `KeyA…`) — прикладной код не меняется.

На desktop: raw mode (termios/Win32 console mode) + ANSI-декодер дают `KeyEvent` из тех же байтов, что readline видит как текст. На AVR: раскладка — это таблица драйвера (у кассы своя, зашитая в прошивку).

### 6.3. EventReader — не новый механизм

`EventReader<T>` — тонкая библиотечная обёртка над **существующим** SPSC `Channel<T>` (`11-concurrency.md:131-186`, рантайм `TscChannel_TNAME`; API корпуса: `new Channel<i32>(3)`, `send/receive/trySend/tryReceive/isFull/isEmpty`):

```ts
interface EventReader<T> {
    poll(): T | null;     // неблокирующе: следующее уже накопленное событие
    available(): bool;    // есть ли события
}
```

`poll()` = `tryReceive()`. Кто наполняет канал — ISR (клавиатура, UART RX), таймер (опрос геймпада), поток (desktop). SPSC-семантика канала — ровно то, что нужно ISR-писателю и главному циклу-читателю.

### 6.4. Драйвер матричной клавиатуры на TSC (касса/пульт)

Полный цикл «прерывание → события → приложение» без единой строчки C:

```ts
// 4x4 matrix: rows driven as outputs, cols read with pullups
const ROWS: u8 = 4;
const keys = new Channel<KeyEvent>(16);

let prev: u8 = 0;              // stable state of the matrix

// scan one pass; called from a timer ISR every ~5 ms (debounce by stability)
function scanMatrix(): void {
    let now: u8 = 0;
    for (let r: u8 = 0; r < ROWS; r++) {
        driveRow(r);
        delayMicroseconds(10);
        now |= readCols() << (r * 4);
    }
    if (now == prev) return;   // debounce: react only to stable changes
    const changed = now ^ prev;
    for (let b: u8 = 0; b < 16; b++) {
        if ((changed & (1 << b)) != 0) {
            keys.send(newKeyEvent(keyCodeOf(b), (now & (1 << b)) != 0));
        }
    }
    prev = now;
}

@isr("TIMER0_COMPA")
function onTick(): void { scanMatrix(); }

function main(): void {
    initMatrix();
    setupTickEveryMs(5);
    loop {
        const ev = keys.receive();          // sleeps until a key event arrives
        if (ev.down && ev.code == KeyCode.KeyEnter) {
            console.log("sale confirmed");  // тот же console.log — в UART-консоль отладки
        }
    }
}
```

Что здесь важно: антидребезг — стабильностью двух подряд равных опросов; события летят из ISR по SPSC-каналу (безопасно, это его контракт); приложение видит готовые `KeyEvent`; отладка — штатным `console.log` в тот же UART. Этот пример — ответ на «хочу, чтобы на моём ЯП писали драйвера».

### 6.5. Desktop: raw mode и тот же KeyEvent

```ts
import { keyboard } from "std/keys";   // новый модуль (фаза 7)

function main(): void {
    keyboard.setRawMode(true);
    const events = keyboard.events();    // EventReader<KeyEvent> над внутренним каналом
    loop {
        const ev = events.poll();
        if (ev != null && ev.down && ev.code == KeyCode.KeyQ && (ev.mods & 2) != 0) {
            console.log("Shift+Q — раскладка не важна, code=KeyQ, key=", ev.key);
        }
    }
}
```

`keyboard` — то самое имя, которое спека уже упоминала (`11-concurrency.md:942`, `14-stdlib.md:1949`), но которого не существовало. Фаза 7 делает спеку правдой (или вычищает — решится сверкой в фазе 9).

---

## 7. Отладка на baremetal

### 7.1. AVR: двунаправленная консоль

- **Вывод:** `console.*` → UART-writer → UDR0. Без printf, без `fdev_setup_stream` (обвязка stdout остаётся в `TSC_INIT()` только для user-`printf` из `std/libc`).
- **Ввод:** UART-reader — дефолтный `process.stdin`; сценарий 5.5.
- **Симуляция:** движок уже умеет исполнять AVR-кейсы в simavr и мержить UART-байты (`16-compiler.md:742-750`, `normalizeSimavrOut`) — добавляется проверка RX: раннер научится кормить кейсы байтами на вход (фаза 8), и интерактивные тесты станут корпусными.

### 7.2. Разделение error и log при одном UART

Физически канал один, поэтому:

- **Рекомендация:** `console.error/warn` идут в тот же UART (документируем); опционально префикс строки (`! ` или `\x1b[33m`) — включается флагом.
- **Альтернативы для продвинутых:** второй UART (у mega2560 есть USART1 — юзер биндит `tsc_console_bind_err` на свой Writer), SWD/SWO-канал (свой Writer, как defmt/RTT в Rust).
- На desktop всё как сегодня: err → stderr (fd 2), отдельный FILE*-writer.

### 7.3. Retro: честность вместо «в никуда»

- Фаза 6 подключает платформенные хедеры через `runtimeHeader` в профилях (механизм уже существует и протестирован кейсом `13-build/platform/runtime-header`).
- Дефолты честные и задокументированные: nes — no-op writer (вывод отбрасывается, это фиксируется в спеке явно, а не молча), genesis — `tsc_log`→kprintf при `-DSGDK`, spectrum — z88dk-printf при `-DZ88DK`.
- Пилот ввода: экспорт `readJoy1/readJoy2` + масок `PAD_*` (уже есть в C, `runtime_nes.h:77-96`) в язык — первый ретро-ввод через `Channel<KeyEvent>`.

### 7.4. Судьба printf

- **Как user-API** (`std/libc`) — остаётся без изменений на платформах с libc.
- **Как внутренность рантайма** — остаётся деталью реализации FILE*-writer-а на desktop.
- **Как путь console** — устраняется. Выигрыш AVR: machinерия avr-libc printf больше не нужна для `console.log` (сравнение размера `.text` до/после — часть DoD фазы 3).

---

## 8. План миграции

Каждая фаза = отдельный issue (эпик со ссылками), TDD (сначала падающие кейсы), спека/книга в том же коммите, коммиты `refactor(io)/feat(io): [WIP|STABLE] …`. Эпик режется на под-эпики: **первый — вывод (фазы 1–5)**, события и retro — следующие.

| Фаза | Содержание | DoD |
|---|---|---|
| **1** | Рантайм: семейство `tsc_out_*`/`tsc_err_*`, глобальные `tsc_console_out/err`, FILE*-writer (desktop), дефолт-ретаргет `tsc_console_bind`. `[WIP]` | хелперы собираются gcc/clang/msvc; вывод байт-в-байт идентичен printf-пути (C-ный smoke) |
| **2** | Кодген: `consoleCall()` эмитит хелперы (мерж соседних литералов, heap-темпы `String _tmp_N` + release сохраняются). Реген ~1350 `expected.c`. | все секции корпуса зелёные пофазно; `expected.out` не тронуты ни в одном кейсе; дифф-аудит регена (флипы только в console-строках) |
| **3** | AVR/ARM: UART-writer/reader (RX!), `console` без printf, унификация `tsc_print_str`→`tsc_out_*`, arm-фикс реализации под `console_uart`. | console-avr кейсы зелёные в simavr, вывод байт-в-байт; `.text` не вырос (ожидаемо — уменьшился); arm собирается |
| **4** | Мост: `process.stdin/stdout/stderr` имеют тип `Reader`/`Writer`; `std/io` доступен на embedded с дефолтами; сверка поверхности со спекой (`flush`, `readLine` sync). | `consume(process.stdin)` компилируется на desktop и avr; кейс-пара на обеих платформах |
| **5** | Раны: E416 «composite value cannot be printed»; `console.timeLog` → реальный `tsc_console_time_log`; неизвестный метод console — ошибка компиляции (`info` — документированный alias `log`); сверка wasm `String` с эмиссией. | по негативному тесту на каждую рану; wasm-кейс лога проходит |
| **6** | Retro-wiring: `runtimeHeader` в профилях nes/genesis/spectrum, честные дефолты, экспорт `readJoy1/2`+`PAD_*` в язык (nes-пилот). | `16-tooling/nes` кейсы включают свой хедер; nes-кейс читает джойстик (кодоген) |
| **7** | События: `KeyEvent`, `KeyCode`, `EventReader` над `Channel<T>`, `std/keys` на desktop (raw mode, ANSI-decode), `keyboard.events()`. | кейсы: desktop события клавиш (эмуляция ввода в раннере), AVR-паттерн ISR→Channel→poll |
| **8** | Честный async + исполнение ввода в раннере: реальные poll-циклы (или документированная синхронная семантика), подача stdin в [R]-кейсы (поле в meta). | io-кейсы переводятся из [F] в [R] с вводом; `err-*` семантика E300 обновлена |
| **9** | Сверка спеки с реальностью: фантомы реализованы (фазы 4/7) или вычищены (`UART.readByte`, `analogRead`); каталог capability получает пункты про ввод. | греп по фантомам пуст или ведёт к реализованным API; INDEX/счётчики обновлены |

Общий инвариант всех фаз: **stdout байт-в-байт** (регресс-контроль `expected.out` по всему корпусу).

---

## 9. Blast radius и риски

| Риск | Масштаб | Митигация |
|---|---|---|
| Регенерация expected.c | ~1350 файлов (82% из 1656 кейсов; 1436 из 2062 `input.tsc` содержат `console.*`; 23 файла с `fprintf`) | реген-скрипт по образцу `_regen290.mjs`; **скрипт обязан переводить meta.json→opts** (профиль allocator/target), иначе static-профили молча деградируют; точечный дифф-аудит; пофазные прогоны раннера по секциям |
| Book-тесты | ~11 assert'ов `toContain('printf')` в 4 файлах | переписываются в фазе 2 вместе с главами |
| Спека/книга | 9 спек-файлов + 8 глав книги (список в Приложении А.4) | правило «в том же коммите», по фазам |
| Производительность AVR | замена printf на хелперы | ожидаем **улучшение** (нет avr-libc printf); контроль `.text` в фазе 3 |
| msvc / Win32 | новая рантайм-семья | без weak symbols; `_read/_write` уже учтены в io.h; CI-сборка фаз 1 |
| wasm | рассинхрон String | закрывается в фазе 5 (сейчас только build-error-тест) |
| Объём фаз 6–8 (события/retro/async) | новый функционал | режутся в отдельные под-эпики после стабилизации вывода (фазы 1–5) |

---

## 10. Открытые вопросы (с рекомендациями)

1. **Имена хелперов**: `tsc_out_*`/`tsc_err_*` (рекомендую — коротко и семантично «в поток вывода/ошибок») против `tsc_print_*`/`tsc_fprint_*` (прецедент `tsc_print_str`, но тянет семантику printf).
2. **API ретаргета**: `console.bind(w)` / `console.bindErr(w)` (рекомендую; расширение вне TS — фиксируем в спеке по П3) против полного аналога Node `new Console({stdout, stderr})` (тяжелее, но буквальнее П2).
3. **Ввод на wasm**: оставить «нет» (рекомендую для первого прохода — у wasm-раннера нет источника ввода) или добавить `env.read` импорт.
4. **Префикс console.error на AVR**: без префикса (рекомендую — чистый вывод) против маркера строки (`! `).
5. **Граница фазы 4**: синхронный `Reader.readLine()` на desktop добавить сразу (рекомендую — спека его уже декларирует) или оставить только `await`-форму.
6. **`keyboard` как имя модуля событий**: оставить (спека уже его упоминает — рекомендую) или выбрать `std/keys`.

---

## 11. Приложение А: инвентарь «как сегодня» (file:line)

### А.1 Компилятор

| Что | Где |
|---|---|
| `consoleCall()` — вся эмиссия console, printf/fprintf | `packages/compiler/src/compiler/codegen/calls/console.ts` (весь файл; AVR-флаш-паттерн ~137-149) |
| Гейт `console.*` | `packages/compiler/src/compiler/codegen/calls/builtin.ts:5-6` |
| Фаннел диспетчера | `packages/compiler/src/compiler/codegen/calls/call-dispatch.ts:129` |
| `process.stdin/stdout/stderr` + E300 | `packages/compiler/src/compiler/codegen/expr/dispatch.ts:134-142` |
| Async-лоуеринг io | `packages/compiler/src/compiler/codegen/async/helpers.ts:81-106` |
| Вызовы Reader/Writer vtable | `packages/compiler/src/compiler/codegen/calls/stdlib.ts:47-57` |
| `process.stdin` тип `TscReader` | `packages/compiler/src/compiler/codegen/types/infer.ts:74` |
| `@isr` кодген | `packages/compiler/src/compiler/codegen/top-level/func.ts:181-193` |
| std/avr, std/io, std/hal, _AVR_FUNC_MAP, _handleStdIo | `packages/compiler/src/compiler/stdlib-registry.ts:45-48, 79-84, 110-114, 126-137, 205-220, 232-264` |
| Capabilities + capabilityDefines | `packages/compiler/src/compiler/profile.ts:5-30, 32-42, 44-66` |
| TSC_DEFINES | `packages/shared/src/toolchain.ts:178-186` |

### А.2 Рантайм

| Что | Где |
|---|---|
| UART putchar / fdev / init (write-only) | `packages/compiler/src/runtime/runtime.h:631-647` |
| `tsc_print_str` (только `TSC_CONSOLE_UART && __AVR__`) | `packages/compiler/src/runtime/runtime.h:648-661` |
| не-AVR пустая init / `TSC_INIT` | `packages/compiler/src/runtime/runtime.h:662-670` |
| `tsc_console_time*` (прецедент хелперов) | `packages/compiler/src/runtime/runtime.h:829-884` |
| `tsc_format_double` / `tsc_dtoa` / `tsc_dec_dtoa` | `packages/compiler/src/runtime/runtime.h:1513-1542, 1558-1565, 1571-1588` |
| io.h: типы, fd-обёртки, sync-хелперы, фейковый async | `packages/compiler/src/runtime/std/io.h:9-21, 23-34, 39-78, 83-116` |
| hal.h desktop-стабы | `packages/compiler/src/runtime/std/hal.h:9, 17-30` |
| avr.h desktop-стабы | `packages/compiler/src/runtime/std/avr.h:14, 23-24` |
| wasm: `#define printf` → `env.log`; импорты | `packages/compiler/src/runtime/runtime_wasm.h` (printf-макро, `:19-20, 77-78, 88-89`) |
| nes: MMIO, PAD_*, readJoy, no-op print | `packages/compiler/src/runtime/runtime_nes.h:46-72, 77-96, 147-158, 215-233` |
| genesis / spectrum | `packages/compiler/src/runtime/runtime_genesis.h:17-28`, `runtime_spectrum.h:20-32` |
| Профили (arm заявляет console_uart) | `packages/compiler/src/profiles/{avr,arm,nes,genesis,spectrum,…}/index.d.tsc` |

### А.3 Тесты

| Что | Где |
|---|---|
| console desktop | `packages/tests/test/cases/14-stdlib/console/*` |
| console avr (simavr) | `packages/tests/test/cases/14-stdlib/console-avr/*` (5 кейсов) |
| io (все [F], без исполнения) | `packages/tests/test/cases/14-stdlib/io/*` (11 кейсов) |
| ISR / Channel | `packages/tests/test/cases/11-concurrency/{isr,channels}/*` |
| runtimeHeader-механизм | `packages/tests/test/cases/13-build/platform/runtime-header` |
| simavr-бэкенд, UART-мерж | `packages/tests/node_modules/@tsclang/test-engine/src/engine.ts:234-236, 341`, `compilers/avr-gcc.ts` |
| [F]-класс раннера | `packages/tests/test/runner.ts:168` |

### А.4 Спека и книга (обновляются по фазам)

Спека: `14-stdlib/14-stdlib.md` (console 111-160, process 528-538, Reader/Writer 640-661), `14-stdlib/14-stdlib-io.md`, `13-build/13-platform-capabilities.md` (120-132, 164-177), `13-build/13-build.md` (wasm 1959-1985, avr 2827), `03-types/03-numbers.md` (102, 339-367), `09-errors/09-errors.md` (239-245), `16-tooling/16-compiler.md` (686-750), `10-async/10-async.md` (1075+), `11-concurrency/11-concurrency.md` (131-186), `INDEX.md`.
Книга: `00-intro/00.4.3-c-output.md`, `00.4.analysis.md`, `00.3.5/00.3.6`, `00.5.1/00.5.2/00.5.4-avr-no-printf.md`, `00.5.analysis.md` + 4 book-теста (11 assert'ов).

---

## 12. Приложение Б: реестр найденных багов (закрывается фазами 3–6, 9)

| # | Баг | Где | Фаза |
|---|---|---|---|
| 1 | Объект/массив в `console.log` → **невалидный C** (`printf("%d", *p)`) — П6 | `codegen/calls/console.ts` (финальный else таблицы типов) | 5 (E416) |
| 2 | `console.timeLog` молча работает как `log` | console.ts | 5 |
| 3 | Неизвестный метод `console.*` тихо логает | console.ts | 5 |
| 4 | `tsc_print_str` не определён вне `__AVR__` при static-аллокаторе (латентная ошибка линковки на nes/genesis) | `runtime.h:648-661` | 3 |
| 5 | arm: `console_uart: true` без реализации | `profiles/arm`, `runtime.h:662-663` | 3 |
| 6 | Ретро-хедеры не подключены (`runtimeHeader` не задан ни одним профилем) | `profiles/{nes,genesis,spectrum}` | 6 |
| 7 | wasm `String {ptr,len,cap}` ≠ эмиссия `.data/.length` | `runtime_wasm.h` | 5 |
| 8 | Спека-фантомы: `keyboard.read()`, `UART.readByte()`, `analogRead`, `Stream`/`flush`/`throws IOError`, «process.stdin реализует Reader», libuv в io | spec (см. А.4) | 9 (частично 4, 7) |
| 9 | Фейковый async-ввод (`*_poll` сразу `_done=true`) | `runtime/std/io.h:83-116` | 8 |
| 10 | Корпус не исполняет ввод | `runner.ts` | 8 |
| 11 | Mojibake-комментарии | `runtime.h:621, 672` | 3 (косметика) |
