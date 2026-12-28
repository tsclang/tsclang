# TSClang — Стандартная библиотека

> Spec status: unverified · #205

## Принципы

1. **Единый API** — всё через `std/`, никакого публичного разделения на уровни
2. **Lazy loading** — компилятор загружает модули по требованию, не парсит весь `std/` при запуске
3. **Tree-shaking** — в бинарник попадает только используемое

## Архитектура stdlib: единый API, модульная реализация

Принцип: **Unity in API, Modularity in Implementation**.

Для пользователя вся стандартная библиотека доступна через единое пространство имён `std/`. Никакого публичного разделения на Core и Extended нет — это детали реализации компилятора, невидимые снаружи.

```typescript
import { parse } from "std/json"   // ✅
import { serve } from "std/net"    // ✅
import { Regex } from "std/regex"  // ✅
// всё через std/, без @tsc/*-пакетов для stdlib
```

### Физическая структура

Все модули stdlib хранятся в `src/std/` внутри компилятора:

```
src/std/
  math.tsc
  json.tsc
  regex.tsc
  net/
    http.tsc
    tcp.tsc
  temporal.tsc
  ...
```

### Lazy loading

Компилятор не парсит всю stdlib при запуске. Модули загружаются только по требованию:

1. При старте компилятор знает пути к `src/std/`, но не загружает содержимое
2. При встрече `import { ... } from "std/json"` — TypeChecker загружает и парсит **только** `std/json`
3. Ownership analysis и type-check проводятся только для загруженных модулей

Это обеспечивает быструю компиляцию: проект без HTTP не платит за парсинг `std/net`.

### Внутреннее разделение (деталь реализации)

Внутри компилятора модули условно делятся на уровни — для управления зависимостями и изоляции:

- **Базовый уровень:** типы владения, `String`, `Error`, `console`, `Math` — загружаются автоматически или при минимальном запросе
- **Расширенный уровень:** `std/json`, `std/net`, `std/regex`, `std/temporal` — загружаются только по `import`

Это **не публичная концепция** языка. Пользователь не видит разницы — всё через `std/`.

### `@tsc/*` — только C-wrapper'ы

Пакеты в scope `@tsc/*` предназначены исключительно для обёрток над C-библиотеками, а не для модулей stdlib:

```typescript
import { sqlite3_open } from "@tsc/sqlite3"  // C-wrapper — ok
import { parse } from "@tsc/json"            // ❌ неправильно — должно быть std/json
```

## Error (base class)

Глобальный базовый класс для всех ошибок — импорт не нужен.

```typescript
class Error {
    message: string
    constructor(message: string) { this.message = message }
}
```

**Правило:** `throw` принимает только экземпляры классов, наследующих `Error`. Бросить произвольный класс или примитив — ошибка компилятора.

> *[NOT YET IMPLEMENTED]* Проверка наследования от `Error` — текущая реализация отвергает строковые литералы, но не проверяет что класс-аргумент `throw new X()` фактически наследует `Error`.

```typescript
class IOError extends Error { }
class NetworkError extends Error {
    code: i32
    constructor(msg: string, code: i32) {
        super(msg)
        this.code = code
    }
}

throw new IOError("not found")      // ✅
throw new NetworkError("timeout", 408)  // ✅
throw "oops"                        // ❌ ошибка компилятора: string не является Error
throw new MyClass()                 // ❌ ошибка компилятора: MyClass не наследует Error
```

> **Осознанный разрыв с TypeScript:** в TS `throw` принимает `any` — можно бросить строку, число, объект. На практике все бросают `Error` или его наследников, но компилятор не требует. В TSClang это правило обязательно: `throw` только `Error`-наследники. Причина: без этого требования `catch (e: IOError)` не может гарантировать тип `e` — это ломает всю систему типизированных ошибок и `throws`-сигнатуры. Разрыв осознан, но обратно совместим: любой TS-код где `throw new SomeError(...)` (а это 99% кода) работает без изменений — достаточно добавить `extends Error`.

C-output — `Error`-иерархия через C-поля, без vtable:
```c
typedef struct { TscError _base; } IOError;    // наследование = первое поле (TscError)
typedef struct { TscError _base; int32_t code; } NetworkError;
```

## Globals

Глобальные объекты и функции — импорт не нужен.

`console` и `process` — глобальные, импорт не нужен.

```typescript
// console — все платформы
console.log("hello")
console.info("info")    // alias log: тот же поток вывода и форматирование
console.error("error")
console.warn("warning")
console.debug("debug")

// таймеры — все платформы (callback-API, НЕ promise-модель)
const id = setTimeout(() => console.log("hello"), 1000)  // number — id таймера
clearTimeout(id)
const tick = setInterval(() => update(), 100)             // number — id интервала
clearInterval(tick)
// Текущая семантика (#398 Ш1, задокументированная граница): после main нет
// событийного цикла, поэтому на desktop колбэк вызывается синхронно в момент
// регистрации (интервал — один раз). Реальное планирование таймеров —
// отложенная модель (см. 10-async «Отложенная модель»). Для ожидания
// используйте `await sleep`.

// sleep — все платформы (только внутри async) — реальное ожидание
await sleep(500)   // пауза 500мс: wall-clock, см. контракты ниже
// Контракт poll по планировщику (#398 Ш1):
//   cooperative (desktop default) — poll блокирующе дорабатывает остаток
//     задержки (Sleep/nanosleep), затем помечает _done;
//   TSC_SCHEDULER_LIBUV — неблокирующая проверка elapsed: uv-idle
//     перезапускает poll, между проверками крутится другой work цикла;
//   embedded — платформенный таймер (например AVR WDT: tsc_sleep_register /
//     tsc_sleep_ready, см. 10-async «@static async function*»);
//   TSC_NO_POSIX без _WIN32 (нет часов) — деградация: немедленный done.

// высокоточный таймер — все платформы
performance.now()  // number — миллисекунды с момента старта программы

// performance.mark / measure — только desktop (требует OS-clock)
performance.mark("start")
// ... работа ...
performance.mark("end")
const entry = performance.measure("my-work", "start", "end")
// entry: { name: string, duration: number, startTime: number }

// console.time / timeLog / timeEnd — удобный сахар над performance.mark/measure
console.time("parse")
parseData(buf)
console.timeLog("parse")    // выводит в stderr: "parse: 5.1ms" — таймер продолжает идти
console.timeEnd("parse")    // выводит в stderr: "parse: 12.3ms" — закрывает таймер

// console.trace — упрощённый трейс, только desktop
console.trace("reached here")   // выводит: "reached here (__FILE__:__LINE__)"
// полный call stack недоступен — только место вызова

// process — только desktop/server
process.exit(0)
process.argv   // string[] — аргументы командной строки
process.env    // env API: .get(key), .has(key) — не Map, итерация недоступна
```

На **embedded** targets `process.exit` / `process.argv` / `process.env` — ошибка компилятора (нет OS, нет процесса). Вместо них — `std/hal` (GPIO, UART, SPI, I2C) и `std/avr` (`serialRead` и др.). Исключение — `process.stdin` / `process.stdout` / `process.stderr`: на профилях с `console_uart` (AVR, ARM) они работают как потоки над UART/semihosting (см. ниже).

**Форматирование значений** (`console.log(x)`):

| Тип `x` | Вывод |
|---------|-------|
| closure / function | `null`, если `fn == NULL` (zero-value); иначе `[Function]` |
| числовой enum | число — как JS/Node: `console.log(Direction.North)` → `0` (#461) |
| строковый enum | строковое значение члена без кавычек: `console.log(Status.Ok)` → `OK` (#461); `const enum` — compile error `E416` (нет runtime-таблицы), числовой `const enum` печатается числом |
| `T | null` / `x?: T` | `null` при отсутствии значения, иначе значение по своему типу — включая строковый enum за указателем/в коробке (#461) |
| массив | `[ 1, 2, 3 ]`; пустой — `[]` (#335) |
| экземпляр класса / анонимный объект / интерфейс только с полями | `{ a: 1, b: true }`; именованный класс — с именем: `Point { x: 0, y: 0 }`; пустой — `Empty {}` (#335) |
| `Arc<T>`, `Weak<T>`, `T*`, nullable `X*` | `null`, если указатель нулевой; иначе печать цели — развёртка полей как у значения (#335) |
| `Map`, `Set`, `Slice`, `Buffer`, tuple, discriminated union, интерфейс с методами | ❌ compile error `E416` — у этих композитов нет печатной формы (#335) |

Формат композитов (`#335`) повторяет Node однострочным выводом: массивы — `[ 1, 2, 3 ]` (пробел после `[`, `" ]"` при непустом), объекты — `{ a: 1, b: true }` через `, `; строки **внутри** композита — одинарные кавычки `'hi'` (на верхнем уровне — без кавычек, как и раньше); поля `x?: T` — значение или `null`, optional-поля интерфейса — значение или `undefined`; вложенность ограничена: уровни 0–2 печатаются полностью, уровень 3+ — плейсхолдер `[Object]` / `[Array]` (память не читается — циклы безопасны по построению); Node-обрезка на 100 элементов НЕ воспроизводится — печатается вся длина. Кодген разворачивает поля статически, элементы массива печатает runtime-циклом над `tsc_out_*` — нового форматтера нет, static-аллокаторы не затрагиваются.

Полный список методов `console`: `log`, `info` (alias `log`), `warn`, `error`, `debug`, `trace`, `time`, `timeLog`, `timeEnd`, `bind`, `bindErr`. Вызов любого другого метода (`console.foo()`) — compile error `E416`: опечатка не должна молча деградировать в лог (#328).

**Компиляция** (PLAN-IO.md L2): `console.*` не использует `printf` — кодген эмитит типизированное семейство `tsc_out_str/_string/_ch/_bool/_i16/_u16/_i32/_u32/_i64/_u64/_f64/_dec` (для `console.error`/`warn` — зеркальное `tsc_err_*`), которое пишет в глобальный `Writer*`-синк платформы (desktop — stdout/stderr, AVR — UART, wasm — env.log). Голый целочисленный литерал (`console.log(42)`) печатается целочисленным форматтером по минимальному вмещающему типу — `tsc_out_i32` в диапазоне i32, `tsc_out_u32` до `4294967295`, шире — `tsc_out_f64` (#379); роутинг не зависит от профиля (одинаковый C на всех таргетах, на `fpu:false` software-float не попадает в бинарник), stdout байт-в-байт как JS (`-0` печатается как `-0`, `String(-0)` при этом даёт `"0"`). Печать нетривиальных выражений маршрутизируется по ширине типа (#380): на профилях с `bits < 32` значения `i8`/`i16` (включая `number` с `defaultNumber:"i16"`) печатаются через `tsc_out_i16`, `u8`/`u16` — через `tsc_out_u16` — div/mod остаются 16-битными и не тянут в бинарник 32-битное программное деление; `size_t`/длины — по фактической ширине `usize` (`u16` на avr/nes); форматтеры делятся по разрядности, а не по каждому типу (`i8` и `i16` используют один `_tsc_fmt_i16`). `i64`/`u64` печатаются на любой разрядности, включая `bits < 32` (#339): форматтеры `_tsc_fmt_i64/_u64` — ручная 64-битная конверсия повторным делением на 10 (как и `${}`-интерполяция через `tsc_i64_to_string`), `printf` `%ll` не используется нигде; E201 остаётся только у strict-правила `no-i64-print` — ширина профиля больше не запрещает печать (сам тип `i64` на bits<32 доступен и до этого). На `bits >= 32` эмиссия прежняя — `tsc_out_i32((int32_t)x)` / `tsc_out_u32((unsigned)x)` без каста на сужение; 16-битные форматтеры байт-в-байт совпадают с 32-битными на общем диапазоне (инвариант закреплён в runtime-smoke). Retro-дефолты честные (#329, PLAN-IO 7.3): `nes` — документированный discard (вывода нет, запись считается успешной); `genesis` с `-DSGDK` — `kprintf` (VDP debug plane), без макроса — discard; `spectrum` с `-DZ88DK` — z88dk stdio (ROM print), без макроса — discard. Для реального вывода на retro — `console.bind(writer)` со своим Writer (PPU text, LCD). `console.time/timeLog/timeEnd(label)` → `tsc_console_time/_log/_end(STR_LIT(label))`. Соседние литеральные куски мержатся в один вызов; завершающий `\n` вливается в последний литерал. Ретаргет из кода на TSC — `console.bind(writer)` / `console.bindErr(writer)` ( Writer из `std/io`; `null` возвращает дефолтный транспорт платформы); stdout байт-в-байт совместим с прежним `printf`-выводом.

На **wasm** `String` — каноническая форма `{data, length, capacity, _refcount}` (как в `runtime.h`), литералы — `STR_LIT(...)`; JS-импорты (`env.log`, `random_seed`, `time_now`) под не-wasm компиляцией (host compile-check раннера) заменяются стабами в том же `runtime_wasm.h` (#328).

Недоступно на embedded (требует OS):
- `process.argv`, `process.exit`, `process.env`
- `std/threads`

`process.stdin` / `process.stdout` / `process.stderr` — доступны на профилях с `console_uart` (AVR, ARM); на retro-таргетах без UART (nes, genesis) — ошибка E300.

Только для embedded:
- `std/sync` — критические секции (`interrupts.disable()`)
- `std/embedded` — `Volatile<T>`, `pointer<T>(addr)`

## Map\<K, V\>

Глобальный класс — импорт не нужен. Ассоциативный массив с ключами и значениями, управляемыми ownership-системой.

**Допустимые типы ключей K:** все примитивы (`i8`..`i64`, `u8`..`u64`, `f32`, `f64`, `boolean`), `string`, `enum`. Классы и интерфейсы — ошибка компилятора.

> Классы запрещены как ключи: TSClang использует value semantics — reference identity отсутствует, компилятор не знает как хэшировать поля. Используй примитивный ID вместо класса как ключа (`user.id` вместо `user`).

На платформах с `allocator: "static"` — `new Map<K,V>()` без capacity → ошибка. `new Map<K,V>(N)` с compile-time N → статическая хеш-таблица в BSS, никакого `malloc`. На `allocator: "none"` — любой `Map` → ошибка.

```typescript
// создание
const m = new Map<string, i32>()
const m = new Map<string, User>()

// запись / чтение
m.set("alice", 42)             // void — move value в map
const v = m.get("alice")       // i32 | null — null если ключ не найден
const v = m.get("alice") ?? 0  // дефолт через ??

// проверка и удаление
m.has("alice")    // boolean
m.delete("alice") // boolean — true если элемент был удалён, false если ключа не было

// размер
m.size   // number, readonly

// итерация
for (const [key, value] of m) { ... }   // по парам
for (const key of m.keys()) { ... }
for (const value of m.values()) { ... }

// очистка
m.clear()  // void — удаляет все элементы, деструкторы вызываются
```

Ownership:
- `m.set(key, value)` — move `value` в map. После вызова `value` недоступен (если не примитив).
- `m.get(key)` — возвращает `Ref<V> | null` для сложных типов, `V | null` для примитивов.
- `m.delete(key)` — возвращает `boolean`: `true` если ключ был найден и удалён, `false` если ключа не было. Деструктор удалённого значения вызывается автоматически.
  ```typescript
  if (cache.delete("key")) { }           // проверка удаления
  const removed = cache.delete("key")    // removed: boolean
  ```

```typescript
// сложные типы — get возвращает Ref
const users = new Map<string, User>()
users.set("alice", new User("Alice", 30))   // move User в map

const u: Ref<User> | null = users.get("alice")  // borrow
if (u != null) console.log(u.name)              // ok — User жив в map

// примитивы — get возвращает copy
const counts = new Map<string, i32>()
counts.set("hits", 42)
const n: i32 | null = counts.get("hits")    // copy
```

C-output — монорфизированная flat struct с fixed capacity:
```c
// TSC_MAP_CAP = 64 (compile-time constant)
typedef struct {
    String _keys[TSC_MAP_CAP];
    int32_t _vals[TSC_MAP_CAP];
    size_t size;
} TscMap_string_i32;
```

### Map\<K, V\> на embedded

На платформах с `allocator: "static"` `Map` полностью доступен при указании compile-time capacity:

```typescript
// ZX Spectrum / NES / Arduino — работает!
@static const hotkeys = new Map<u8, Action>(16)   // 16 слотов в BSS
@static const config  = new Map<string, i32>(8)   // строковые ключи, 8 слотов

hotkeys.set(0x01, Action.Draw)
hotkeys.set(0x02, Action.Fill)

const action = hotkeys.get(0x01)   // Action | null
```

C-output — статическая таблица (struct-of-arrays), никакого `malloc`. Операции `tsc_staticmap_<op>_<K>_<V>` компилятор генерирует в `.c` по требованию — по одной функции на пару типов ключ/значение, а не макросом из runtime.h (#363):

```c
typedef struct {
    uint8_t keys[16]; Action values[16]; bool used[16];
    size_t capacity; size_t count;
} StaticMap_u8_Action;

static StaticMap_u8_Action hotkeys = {.capacity = 16};

static inline void tsc_staticmap_set_u8_Action(StaticMap_u8_Action *m, uint8_t key, Action val) {
    /* linear scan: обновить существующий ключ, иначе занять свободный слот */
}
```

Ключи — скаляры (сравнение `==`) или `string` (сравнение `tsc_string_eq`, работает и с `String`-литералами в PROGMEM на AVR). Несравнимый ключ (класс, структура) → ошибка компиляции:

```
error[E418]: TypeError: StaticMap key type must be a scalar or string; 'Pt' is not comparable
```

Переполнение (insert сверх capacity) → `set` молча не вставляет (нет исключений на bare metal — ёмкость задана compile-time, выходить за неё считается ошибкой проектирования).

**Паттерны-альтернативы** для `allocator: "none"` или случаев когда `Map` избыточен:

**Паттерн 1: `switch` — для compile-time известных ключей**

Подходит для: кодов команд, адресов регистров, enum-значений, любых ключей известных при написании кода.

```typescript
// вместо Map<u8, i32>:
function getLimit(channel: u8): i32 | null {
    switch (channel) {
        case 0x01: return 100
        case 0x02: return 200
        case 0x03: return 500
        default:   return null
    }
}
```

avr-gcc компилирует в jump table → O(1), нет heap, нет struct, нет overhead.

**Паттерн 2: массив по индексу — для плотных integer-ключей**

Подходит для: channel ID, device address, port number — когда ключи образуют плотный диапазон.

```typescript
// вместо Map<u8, i32> с ключами 0..7:
const limits: i32[8] = [100, 200, 500, 100, 200, 500, 100, 200]
const val = limits[channel]   // O(1), на стеке
```

Для разреженных диапазонов — массив с sentinel-значением:

```typescript
const limits: i32[256] = [0, ...]   // 0 = "not set"
limits[0x01] = 100
limits[0x02] = 200
const val = limits[key]
if (val == 0) { /* not found */ }
```

**Паттерн 3: массив пар с linear scan — для небольших runtime-ключей**

Если ключи известны только в runtime и не образуют плотный диапазон — массив пар с линейным поиском. Работает для N ≤ 16, дальше switch эффективнее.

```typescript
interface Entry<K, V> { key: K; value: V }

const table: Entry<u8, i32>[8] = [
    { key: 0x01, value: 100 },
    { key: 0x02, value: 200 },
    { key: 0x00, value: 0 },   // остальные — заглушки
    // ...
]
let tableSize: i32 = 2

function lookup(key: u8): i32 | null {
    for (const e of table.slice(0, tableSize)) {
        if (e.key == key) return e.value
    }
    return null
}
```

O(N) поиск — приемлемо для маленьких таблиц. Всё на стеке, heap не нужен.

**Паттерн 4: `HashMap<K, V>` — хеш-таблица фиксированного размера**

Для `allocator: "none"` когда нужен O(1) поиск по runtime-ключам и N > 16.
Open addressing с linear probing, вся память в BSS. Ключи — только `string`
(djb2 + `tsc_string_eq`), значение — любой тип (#364):

```typescript
import { HashMap } from "std/embedded"

const map = new HashMap<string, i32>(32)
map.set("health", 100)
map.set("ammo", 50)

const hp = map.get("health")   // i32 | null
```

```c
typedef struct {
    String keys[32]; int32_t values[32]; bool used[32];
    size_t capacity; size_t count;
} HashMap_string_i32;

static inline void tsc_hashmap_set_string_i32(HashMap_string_i32 *m, String key, int32_t val) {
    uint32_t h = tsc_djb2(key) % (uint32_t)m->capacity;   /* из std/embedded.h */
    /* linear probe, strcmp-эквивалент — tsc_string_eq (PROGMEM-safe на AVR) */
}
```

Операции `tsc_hashmap_<op>_<K>_<V>` компилятор генерирует в `.c` по требованию
— на пару типов, значение любого C-типа. `delete` — backward-shift: записи,
прошедшие мимо удалённого слота, подтягиваются назад, кластер не рвётся.

**Паттерн 5: `StaticMap` — compile-time таблица**

Встроенный класс из `std/embedded`. Ключи обязаны быть compile-time константами — runtime ключи → ошибка компилятора. Компилятор генерирует функцию поиска: switch по бакету `djb2(key) % N`, внутри — точная проверка `tsc_string_eq` (#363):

```typescript
const opcodes = new StaticMap({
    "LDA": 0xA9,
    "STA": 0x8D,
    "JMP": 0x4C,
    "NOP": 0xEA,
})

const opcode = opcodes.get("LDA")   // 0xA9
```

```c
static opt_u8 _staticmap_0_get(String key) {
    uint32_t _h = tsc_djb2(key);
    switch (_h % 4) {
        case 0: if (tsc_string_eq(key, STR_LIT("LDA"))) return (opt_u8){true, 0xA9}; break;
        /* ... остальные бакеты ... */
    }
    return (opt_u8){false, 0};
}
```

Только `.get` — StaticMap неизменяем (мутаторы `set`/`has`/`delete`/`clear` → E418, см. std/embedded ниже).

**Сводная таблица:**

| Паттерн | Ключи | Поиск | Heap | Применение |
|---------|-------|-------|------|-----------|
| `switch` | compile-time | O(1) | нет | коды команд, enum |
| массив по индексу | плотный integer | O(1) | нет | channel ID, port |
| массив пар | runtime, N ≤ 16 | O(N) | нет | маленькие таблицы |
| `HashMap<K,V>` | runtime, N > 16 | O(1) | нет | игровые объекты, конфиг |
| `StaticMap` | compile-time | O(1) | нет | opcode tables, hotkeys |
| `new Map<K,V>(N)` | runtime | O(1) | нет (static) | `allocator: "static"` |

**Когда ни один паттерн не подходит** — пересмотреть размер таблицы или перейти на `allocator: "static"`.

## Buffer

Глобальный класс для работы с бинарными данными — байтовый буфер с удобным API для I/O. Импорт не нужен. Доступен на всех платформах.

```typescript
// создание
const buf = new Buffer(1024)                            // нули, size=1024
// Buffer.alloc(size)                                   // [NOT YET IMPLEMENTED]
// Buffer.alloc(size, fill)                             // [NOT YET IMPLEMENTED]
// Buffer.from(u8[])                                    // [NOT YET IMPLEMENTED]
// Buffer.from(string, encoding)                        // [NOT YET IMPLEMENTED]
// Buffer.concat([buf1, buf2, buf3])                    // [NOT YET IMPLEMENTED]

// размер
buf.length   // number, readonly

// доступ к байтам
buf[0]        // u8 — чтение
buf[0] = 0xFF // запись

// zero-copy view
// buf.view(4, 12): Slice<u8>                           // [NOT YET IMPLEMENTED]
// buf.viewMut(0, 4): MutSlice<u8>                      // [NOT YET IMPLEMENTED]

// zero-copy slice (текущая реализация)
buf.slice(4, 12)           // Buffer — zero-copy view, байты 4..11

// копирование
// buf.copy(target, targetStart?, sourceStart?, sourceEnd?): usize  // [NOT YET IMPLEMENTED]

// заполнение
buf.fill(value: u8)         // void — заполняет весь буфер
// buf.fill(value, start?, end?)                        // [NOT YET IMPLEMENTED] start/end параметры

// поиск
// buf.indexOf(value: u8, start?: i32): i32             // [NOT YET IMPLEMENTED]
// buf.includes(value: u8): boolean                     // [NOT YET IMPLEMENTED]
// buf.equals(other: Buffer): boolean                   // [NOT YET IMPLEMENTED]

// конвертация в строку
// buf.toString("utf8" | "ascii" | "hex" | "base64"): string  // [NOT YET IMPLEMENTED]
```

C-output:
```c
typedef struct {
    uint8_t* data;
    size_t   length;
} Buffer;
```

## DataView

Чтение и запись примитивных типов в `Buffer` по произвольным смещениям с контролем byte order (endianness). Импорт не нужен. Критично для парсинга бинарных протоколов.

Старые LE-only методы (`getU16LE`, `setU32LE`, и т.д.) сохранены как алиасы (`LE` = `littleEndian: true`). Новый API с endianness parameter поддерживает все типы и big/little endian.

```typescript
const buf = Buffer.alloc(64)
const dv = new DataView(buf)          // весь буфер
const dv = new DataView(buf, 4, 16)   // byteOffset=4, byteLength=16

dv.byteLength   // number
dv.byteOffset   // number

// чтение (littleEndian по умолчанию = false — big-endian)
dv.getU8(offset)
dv.getI8(offset)
dv.getU16(offset, littleEndian?: boolean)
dv.getI16(offset, littleEndian?: boolean)
dv.getU32(offset, littleEndian?: boolean)
dv.getI32(offset, littleEndian?: boolean)
dv.getU64(offset, littleEndian?: boolean)
dv.getI64(offset, littleEndian?: boolean)
dv.getF32(offset, littleEndian?: boolean)
dv.getF64(offset, littleEndian?: boolean)

// запись
dv.setU8(offset, value)
dv.setI8(offset, value)
dv.setU16(offset, value, littleEndian?: boolean)
// ... аналогично для всех типов

// пример: парсинг бинарного заголовка протокола
type PacketHeader = {
    magic:   u32   // big-endian
    version: u16
    length:  u32
    checksum: u32
}

function parseHeader(buf: Ref<Buffer>): PacketHeader {
    const dv = new DataView(buf)
    return {
        magic:    dv.getU32(0),         // big-endian (по умолчанию)
        version:  dv.getU16(4),
        length:   dv.getU32(6),
        checksum: dv.getU32(10),
    }
}
```

C-output — `getU32` big-endian:
```c
uint32_t tsc_DataView_getU32(DataView* dv, size_t offset, bool little_endian) {
    uint8_t* p = dv->buffer->data + dv->byte_offset + offset;
    if (little_endian)
        return (uint32_t)p[0] | ((uint32_t)p[1]<<8) | ((uint32_t)p[2]<<16) | ((uint32_t)p[3]<<24);
    else
        return ((uint32_t)p[0]<<24) | ((uint32_t)p[1]<<16) | ((uint32_t)p[2]<<8) | (uint32_t)p[3];
}
```

## process.stdin / stdout / stderr

`process.stdin` — настоящий `Reader`, `process.stdout` / `process.stderr` — настоящие `Writer` из `std/io` (PLAN-IO.md фаза 4): их можно передавать в функции, принимающие `Reader`/`Writer`, и в `console.bind`. Транспорт выбирается профилем: desktop — POSIX/Win32 fds 0/1/2; AVR (`console_uart`) — USART0; ARM (`console_uart`) — semihosting. Канал **raw**: без трансляции `\n` → `\r\n` (это L2-фича `console`).

```typescript
// await-форма (desktop; требует async-контекст)
const line = await process.stdin.readLine()   // string | null (null = EOF)
if (line == null) { /* EOF */ } else { console.log(line) }  // else сужает до string
const all  = await process.stdin.readAll()    // u8[]

await process.stdout.write("hello")
await process.stderr.write("error\n")

// sync-форма (statement-позиция; на AVR async недоступен — единственная форма)
process.stdout.write("hello\n")               // -> _tsc_write_str_bytes(...)

// как аргументы
function countBytes(r: Reader): i32 { const buf = new u8[64]; return r.read(buf); }
console.log(countBytes(process.stdin));
console.bind(process.stdout);                 // console.* ретаргетится на stdout

// свободные функции std/io
await pipe(process.stdin, process.stdout);    // эхо
await writeAll(w, bytes);
```

**AVR-специфика:** `readLine` / `readAll` на AVR тянут `malloc` (динамический буфер) — на static-аллокаторе недоступны; `read(buf)` / `write(s)` — чисто стековые. На AVR нет EOF: UART-чтение блокируется до первого байта, затем отдаёт готовое (см. `14-stdlib-avr.md`).

**Тестирование:** кейс-каталог может содержать `stdin.txt` — его содержимое подаётся в stdin бинарника при запуске (иначе stdin закрывается сразу — EOF).

## Совместимость с платформами

| Модуль | Desktop | Embedded (ARM) | Embedded (AVR) | Примечание |
|--------|---------|----------------|----------------|------------|
| `std/string` | ✅ | ✅ | ✅ | |
| `std/math` | ✅ | ✅ | ✅ | |
| `std/libc` | ✅ | ✅ | 🟡 | AVR: без `malloc`/`free` |
| `std/random` | ✅ | 🟡 | 🟡 | `HardwareRandom` — только на embedded с RNG-периферией |
| `std/temporal` | ✅ | 🟡 | ✅ | ARM: без wall clock, только monotonic tick |
| `std/io` | ✅ | 🟡 | 🟡 | Reader/Writer + process.std* везде, где есть транспорт; readAll/readLine требуют heap |
| `std/fs` | ✅ | ❌ | ❌ | требует файловую систему |
| `std/net` | ✅ | ❌ | ❌ | требует TCP/IP стек |
| `std/ws` | ✅ | ❌ | ❌ | поверх `std/net` |
| `std/threads` | ✅ | ❌ | ❌ | требует OS-потоки (libuv) |
| `std/reactive` | ✅ | ❌ | ❌ | поверх `std/threads` |
| `std/hal` | ✅ | ✅ | ✅ | HAL интерфейсы (GPIO, UART, SPI, I2C); desktop — mock-реализация для тестов |
| `std/embedded` | ❌ | ✅ | ✅ | Низкоуровневый доступ: `Volatile<T>`, `pointer<T>(addr)` |
| `std/sync` | ❌ | ✅ | ✅ | атомики без ОС (spin-lock, barrier) |
| `std/avr` | ❌ | ✅ | ✅ | AVR-specific (GPIO, UART, etc.) |
| `std/nes` | ❌ | ❌ | ❌ | NES-only: `readJoy1`/`readJoy2` + `PAD_*` (#329) |

**Легенда:** ✅ — полная поддержка, 🟡 — частичная поддержка, ❌ — недоступно

Компилятор проверяет совместимость при импорте. Попытка использовать `std/fs` на embedded-таргете — ошибка компилятора.

```typescript
// target: avr
import { readFile } from "std/fs"   // ❌ ошибка компилятора: std/fs не поддерживается на AVR
import { gpio } from "std/embedded" // ✅
```

### Механизм conditional availability

Stdlib модули декларируют поддерживаемые платформы через `@platform`:

```typescript
// Внутри stdlib: std/net доступен только на desktop и arm
@platform("desktop", "arm")
module std/net {
    export function connect(host: string, port: u16): Socket
}
```

При импорте на неподдерживаемой платформе — ошибка компилятора:

```
error: std/net is not available on target "avr"
  this module requires one of: desktop, arm
```

Тот же механизм `@platform` используется в пользовательском коде (см. [11-concurrency.md](../11-concurrency/11-concurrency.md)).

### Короткий импорт

Все `std/`-модули можно импортировать без префикса — эквивалентные формы:

```typescript
import { Thread } from "std/threads"   // явная форма (рекомендуется)
import { Thread } from "threads"       // краткая форма
```

Порядок резолюции для короткого имени:
1. `./name.tsc` — локальный файл
2. `std/name` — stdlib
3. ошибка компилятора

Подробнее о форматах импорта — в [13-build.md](../13-build/13-build.md).

## Официальные пакеты в реестре (`@tsc/*`)

Популярные C-wrappers публикуются в реестре `registry.tsclang.org` как `@tsc/*`:

```
@tsc/sqlite3   — SQLite3
@tsc/openssl   — OpenSSL
@tsc/curl      — libcurl
@tsc/zlib      — zlib
@tsc/pcre      — PCRE2 (полный синтаксис regex: backreferences, lookahead, Unicode)
```

**`@tsc/pcre`** — обёртка над libpcre2. Поддерживает полный PCRE-синтаксис включая backreferences, lookahead/lookbehind, именованные группы, Unicode категории (`\p{L}`). API идентично `std/regex` — замена импорта без изменения кода.

```typescript
import { Regex } from "@tsc/pcre"   // вместо "std/regex"
// остальной код без изменений
```

⚠️ **ReDoS**: паттерны с backtracking (`(a+)+`, `(a|aa)*`) могут зависнуть на специально сконструированном вводе. Не использовать с untrusted input без предварительного аудита паттернов. На embedded — ошибка компилятора (требует heap, ~50KB flash).

Установка и использование аналогичны любому пакету из реестра:

```bash
tsclang install @tsc/sqlite3
```

```typescript
import { sqlite3_open } from "@tsc/sqlite3"
```

---

## std/io

Абстракция потоков — базовые интерфейсы `Reader` и `Writer` (L0 из PLAN-IO.md). Используются для построения поверх них (файлы, сеть, serial).

```typescript
import { Reader, Writer, readAll, writeAll, pipe } from "std/io"

interface Reader {
    read(buf: u8[]): number        // прочитать в буфер; 0 = EOF
}

interface Writer {
    write(data: string): void
    write(data: u8[]): void
}

// свободные функции (await-форма; на AVR недоступны — malloc)
const bytes = await readAll(reader)      // u8[]
await writeAll(writer, bytes)            // void
await pipe(reader, writer)               // void — перекачать до EOF

// await-методы потоков
const line = await process.stdin.readLine()   // string | null (null = EOF)
await process.stdout.write("hello")
```

**C-представление** (canonical в `runtime.h`, guard `TSC_READER_DEFINED` / `TSC_WRITER_DEFINED`):

```c
typedef struct { size_t (*read)(void *self, uint8_t *buf, size_t len); } Reader_vtable;
typedef struct { void *self; const Reader_vtable *vtable; } Reader;
typedef struct { size_t (*write)(void *self, const uint8_t *buf, size_t len); } Writer_vtable;
typedef struct { void *self; const Writer_vtable *vtable; } Writer;
```

Синхронный member-вызов в statement-позиции (`w.write("s")`, `r.read(buf)`) компилируется в прямой vtable-вызов / `_tsc_write_str_bytes` (корректно обрабатывает flash-литералы AVR). `process.stdin` реализует `Reader`, `process.stdout` / `process.stderr` реализуют `Writer` — теперь это один и тот же тип, а не fd-обёртки.

## std/fs

Все операции async. Реализация зависит от платформы:

| Платформа | Реализация |
|-----------|-----------|
| Desktop/Server | POSIX / Windows API |
| Embedded (SD карта) | FatFS |
| Embedded (Flash) | LittleFS |

```typescript
import fs from "std/fs"

// файлы
const text = await fs.readFile("data.txt")            // string throws IOError
const raw  = await fs.readFileBytes("data.bin")       // u8[] throws IOError
await fs.writeFile("out.txt", "hello")                // void throws IOError
await fs.writeFileBytes("out.bin", bytes)             // void throws IOError
await fs.appendFile("log.txt", "new line\n")          // void throws IOError
await fs.deleteFile("old.txt")                        // void throws IOError
await fs.copyFile("src.txt", "dst.txt")               // void throws IOError
await fs.moveFile("old.txt", "new.txt")               // void throws IOError

// директории
await fs.mkdir("mydir")                               // void throws IOError
await fs.mkdir("a/b/c", { recursive: true })          // создать вложенные
await fs.rmdir("mydir")                               // void throws IOError
await fs.rmdir("mydir", { recursive: true })          // удалить со содержимым
const entries = await fs.readDir(".")                 // DirEntry[] throws IOError

// мета
const exists = await fs.exists("file.txt")            // boolean
const info   = await fs.stat("file.txt")              // FileStat throws IOError
const isFile = await fs.isFile("file.txt")            // boolean
const isDir  = await fs.isDir("mydir")                // boolean
```

Типы:

```typescript
interface DirEntry {
    name: string        // имя файла/директории
    path: string        // полный путь
    isFile: boolean
    isDir: boolean
}

interface FileStat {
    size: i64           // размер в байтах
    createdAt: Date
    modifiedAt: Date
    isFile: boolean
    isDir: boolean
}
```

## std/net

Реализация зависит от платформы: POSIX sockets на desktop/server, lwIP на embedded.

### fetch (глобальный)

```typescript
// GET
const res = await fetch("https://api.example.com/users")
const users = await res.json<User[]>()

// POST
const res = await fetch("https://api.example.com/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(user),
})

// Response
res.status    // number — 200, 404, 500...
res.ok        // boolean — status 200-299
res.headers   // Map<string, string>
await res.text()        // string throws NetworkError
await res.json<T>()     // T throws NetworkError | ParseError
await res.bytes()       // u8[] throws NetworkError
```

### HTTP сервер

```typescript
import { HttpServer, HttpRequest, HttpResponse } from "std/net"

const server = new HttpServer(async (req: HttpRequest, res: HttpResponse) => {
    if (req.method === "GET" && req.path === "/") {
        res.status = 200
        res.headers.set("Content-Type", "text/plain")
        await res.send("Hello, World!")
    } else {
        res.status = 404
        await res.send("Not Found")
    }
})

await server.listen(8080)
console.log("listening on :8080")
```

```typescript
interface HttpRequest {
    method:  string               // "GET", "POST", ...
    path:    string               // "/users/42"
    headers: Map<string, string>
    body:    string | null
}

interface HttpResponse {
    status:  number
    headers: Map<string, string>
    send(body: string): void throws IOError
    send(body: u8[]): void throws IOError
    json<T>(data: T): void throws IOError
}
```

### TCP сокеты

```typescript
import { TCPSocket, TCPServer } from "std/net"

// клиент
const socket = await TCPSocket.connect("localhost", 8080)  // throws NetworkError
await socket.write("hello\n")
const line = await socket.readLine()   // string | null
socket.close()

// сервер
const server = new TCPServer()
await server.listen(8080)
while (true) {
    const client = await server.accept()   // TCPSocket
    const data = await client.readAll()
    await client.write("ok")
    client.close()
}
```

### UDP сокеты

```typescript
import { UDPSocket } from "std/net"

const socket = new UDPSocket()
await socket.bind(8080)

// отправка
await socket.send("192.168.1.1", 8080, bytes)

// приём
const { data, addr, port } = await socket.receive()  // throws NetworkError
```

## std/ws

WebSocket клиент и сервер. Работает на desktop/server и embedded (например ESP32 + lwIP).

```typescript
import { WebSocket, WebSocketServer } from "std/ws"

// клиент
const ws = await WebSocket.connect("ws://localhost:8080")  // throws NetworkError

ws.onMessage((data: string) => {
    console.log("received:", data)
})

ws.onClose(() => {
    console.log("disconnected")
})

await ws.send("hello")
await ws.close()

// бинарные данные
ws.onMessage((data: u8[]) => { ... })
await ws.sendBytes(bytes)

// сервер
const server = new WebSocketServer()

server.onConnect((client: WebSocket) => {
    client.onMessage((data: string) => {
        client.send(`echo: ${data}`)
    })
})

await server.listen(8080)
```

## std/math

`Math` — глобальный объект, импорт не нужен.

### Константы

```typescript
Math.PI       // 3.141592653589793
Math.E        // 2.718281828459045
Math.SQRT2    // 1.4142135623730951
Math.SQRT1_2  // 0.7071067811865476  (1 / √2)
Math.LN2      // 0.6931471805599453
Math.LN10     // 2.302585092994046  (runtime: log(10.0))
Math.LOG2E    // 1.4426950408889634
Math.LOG10E   // 0.4342944819032518
```

### Методы

```typescript
// округление
Math.floor(4.7)       // f64 → f64 — 4.0
Math.ceil(4.2)        // f64 → f64 — 5.0
Math.round(4.5)       // f64 → f64 — 5.0
Math.trunc(4.9)       // f64 → f64 — 4.0

// арифметика
Math.abs(-5)          // перегрузка: i32|f64 → тот же тип
Math.pow(2.0, 10.0)   // f64 → f64 — 1024.0
Math.sqrt(9.0)        // f64 → f64 — 3.0
Math.cbrt(27.0)       // f64 → f64 — 3.0
Math.hypot(3.0, 4.0)  // f64 → f64 — 5.0

// тригонометрия (радианы)
Math.sin(Math.PI / 2) // 1.0
Math.cos(0.0)         // 1.0
Math.tan(Math.PI / 4) // 1.0
Math.asin(1.0)        // Math.PI / 2
Math.acos(1.0)        // 0.0
Math.atan(1.0)        // Math.PI / 4
Math.atan2(1.0, 1.0)  // Math.PI / 4

// гиперболическая тригонометрия
Math.sinh(0.0)        // f64 → f64 — 0.0
Math.cosh(0.0)        // f64 → f64 — 1.0
Math.tanh(0.0)        // f64 → f64 — 0.0
Math.asinh(0.0)       // f64 → f64 — 0.0
Math.acosh(1.0)       // f64 → f64 — 0.0
Math.atanh(0.5)       // f64 → f64 — 0.5493...

// логарифмы
Math.log(Math.E)      // 1.0
Math.log2(8.0)        // 3.0
Math.log10(1000.0)    // 3.0
Math.log1p(0.0)       // f64 → f64 — 0.0  (ln(1 + x), точнее чем log(1+x) при x→0)
Math.exp(1.0)         // Math.E
Math.expm1(0.0)       // f64 → f64 — 0.0  (e^x - 1, точнее при x→0)

// утилиты
Math.min(3, 1, 4, 1)            // variadic (≥1 arg): i32|f64 → тот же тип; 0 args → compile error
Math.max(3, 1, 4, 1)            // variadic (≥1 arg): i32|f64 → тот же тип; 0 args → compile error
Math.min(...arr)                 // spread: числовой массив → тип элемента; пустой массив → runtime error
Math.max(...arr)                 // mixed spread + non-spread → compile error; non-numeric array → compile error
Math.clamp(15, 0, 10)      // перегрузка: i32|f64 → тот же тип — 10
Math.sign(-5.0)            // f64 → f64 — -1.0
Math.sign(0.0)             // 0.0
Math.sign(5.0)             // 1.0
Math.clz32(1)              // i32 → i32 — 31  (число ведущих нулей в 32-битном представлении)
Math.imul(3, 4)            // (i32, i32) → i32 — 12  (32-битное целочисленное умножение с переполнением)
Math.fround(1.337)         // f64 → f32  (ближайшее представление в f32)

// safe casts (TSClang-specific, для no-lossy-cast escape hatch)
Math.saturatingCast<i32>(5000000000 as i64)  // i64 → i32 — 2147483647 (clamp к INT32_MAX)
Math.saturatingCast<i32>(42 as i64)          // i64 → i32 — 42 (влезает, без изменений)
Math.checkedCast<i32>(5000000000 as i64)     // i64 → i32|null — null (не влезает)
Math.checkedCast<i32>(42 as i64)             // i64 → i32|null — 42 (влезает)
// См. [13-strict-mode → no-lossy-cast](../13-build/13-strict-mode.md#no-lossy-cast) для C-output, MISRA/IEC compliance и практических примеров.

// random (0..1, без seed)
Math.random()              // f64 — [0.0, 1.0)
```

### Полная таблица сигнатур

| Метод | Сигнатура | C-маппинг |
|-------|-----------|-----------|
| `floor` | `(x: f64): f64` | `floor(x)` |
| `ceil` | `(x: f64): f64` | `ceil(x)` |
| `round` | `(x: f64): f64` | `round(x)` |
| `trunc` | `(x: f64): f64` | `trunc(x)` |
| `abs` | `(x: f64): f64` / `(x: i32): i32` | `fabs(x)` / `abs(x)` |
| `pow` | `(b: f64, e: f64): f64` | `pow(b, e)` |
| `sqrt` | `(x: f64): f64` | `sqrt(x)` |
| `cbrt` | `(x: f64): f64` | `cbrt(x)` |
| `hypot` | `(a: f64, b: f64): f64` | `hypot(a, b)` |
| `sin` | `(x: f64): f64` | `sin(x)` |
| `cos` | `(x: f64): f64` | `cos(x)` |
| `tan` | `(x: f64): f64` | `tan(x)` |
| `asin` | `(x: f64): f64` | `asin(x)` |
| `acos` | `(x: f64): f64` | `acos(x)` |
| `atan` | `(x: f64): f64` | `atan(x)` |
| `atan2` | `(y: f64, x: f64): f64` | `atan2(y, x)` |
| `sinh` | `(x: f64): f64` | `sinh(x)` |
| `cosh` | `(x: f64): f64` | `cosh(x)` |
| `tanh` | `(x: f64): f64` | `tanh(x)` |
| `asinh` | `(x: f64): f64` | `asinh(x)` |
| `acosh` | `(x: f64): f64` | `acosh(x)` |
| `atanh` | `(x: f64): f64` | `atanh(x)` |
| `log` | `(x: f64): f64` | `log(x)` |
| `log2` | `(x: f64): f64` | `log2(x)` |
| `log10` | `(x: f64): f64` | `log10(x)` |
| `log1p` | `(x: f64): f64` | `log1p(x)` |
| `exp` | `(x: f64): f64` | `exp(x)` |
| `expm1` | `(x: f64): f64` | `expm1(x)` |
| `min` | `(...args: f64): f64` / `(...args: i32): i32` (≥1 arg) | inline / helper var |
| `max` | `(...args: f64): f64` / `(...args: i32): i32` (≥1 arg) | inline / helper var |
| `clamp` | `(v: f64, lo: f64, hi: f64): f64` / i32 | inline |
| `sign` | `(x: f64): f64` | inline |
| `clz32` | `(x: i32): i32` | `__builtin_clz(x)` (GCC/Clang) |
| `imul` | `(a: i32, b: i32): i32` | `(int32_t)((int32_t)(a) * (int32_t)(b))` |
| `fround` | `(x: f64): f32` | `(float)(x)` |
| `saturatingCast` | `<T>(x: numeric): T` | inline clamp to T range |
| `checkedCast` | `<T>(x: numeric): T \| null` | inline opt_T with range check |
| `random` | `(): f64` | runtime RNG |

## std/string

### Unicode extension methods

Extension methods для работы с Unicode — импортируются явно:

```typescript
import { chars, charCount, graphemes, codePointAt, graphemeAt, sliceChars } from "std/string"

const s = "привет❤️"

s.chars()                  // Iterator<number> — codepoints (1087, 1088...), O(1) per step
s.charCount()              // number — количество codepoints, O(n)
s.graphemes()              // Iterator<string> — графемные кластеры ("п", "р", "❤️")
s.codePointAt(byteIdx)     // number — codepoint по байтовому смещению
s.graphemeAt(byteIdx)      // string — графемный кластер по байтовому смещению
s.sliceChars(start, end)   // string — безопасный срез по codepoint-индексам, O(n)
```

`codePointAt(byteIdx)` и `graphemeAt(byteIdx)` принимают **байтовое смещение** — удобно после `indexOf`: смещение уже известно, сканировать с начала не нужно. Декодирование одного UTF-8 символа — O(1..4 байта).

utf8proc (UAX #29, ~300KB, C-native) — *[PLANNED]* будет использоваться для сегментации графемных кластеров. Текущая реализация — упрощённая: один codepoint = один grapheme (без UAX #29 boundary rules). Комбинирующие символы и emoji-последовательности (`❤️`) не группируются.

```
error: grapheme methods require utf8proc (~300KB) — unavailable on platform "avr-atmega328p" (flash: 32KB)
  hint: use chars() / codePointAt() for byte-level iteration
```

Методы без utf8proc (доступны везде): `chars()`, `charCount()`, `codePointAt()`, `indexOf()`, байтовый `slice()`.

```typescript
// паттерн: найти подстроку → получить символ по смещению
const idx = s.indexOf("❤️")        // байтовое смещение, O(n)
if (idx >= 0) {
    const g = s.graphemeAt(idx)    // "❤️", O(1 символа)
}
```

### Regex

`Regex` живёт в `std/regex` — единственный источник. Импорт из `std/string` отсутствует.

Литеральный синтаксис `/pattern/flags` — сахар для `new Regex("pattern", "flags")`:
```typescript
import { Regex } from "std/regex"

const re = /^\d+$/           // = new Regex("^\\d+$")
const rei = /hello/i         // = new Regex("hello", "i")
```

Строковые методы принимают `Regex` из `std/regex`:
```typescript
"123-4567".match(/\d+/)      // Match | null
"a,b,c".split(/,/)           // string[]
"hello".replace(/l+/, "r")   // string
```

Подробное API — см. раздел `std/regex`.

### Кодирование

```typescript
import { atob, btoa, encodeURI, decodeURI, encodeURIComponent, decodeURIComponent } from "std/string"

// base64 (browser-style)
btoa(s: string): string              // "hello" → "aGVsbG8="
atob(s: string): string              // "aGVsbG8=" → "hello"

// URL encoding (JS-compatible names)
encodeURI(s: string): string                    // "hello world" → "hello%20world"
decodeURI(s: string): string throws ParseError  // "hello%20world" → "hello world"
encodeURIComponent(s: string): string                    // "a=b&c=d" → "a%3Db%26c%3Dd"
decodeURIComponent(s: string): string throws ParseError  // "a%3Db%26c%3Dd" → "a=b&c=d"

// base64 (byte-level) [NOT YET IMPLEMENTED]
// base64.encode(bytes: u8[]): string
// base64.decode(s: string): u8[] throws ParseError

// hex [NOT YET IMPLEMENTED]
// hex.encode(bytes: u8[]): string     // "deadbeef"
// hex.decode(s: string): u8[] throws ParseError
```

### Форматирование

```typescript
import { format } from "std/string"

format("Hello %s, you are %d years old", name, age)   // string
format("Pi is %.2f", Math.PI)                          // "Pi is 3.14"
format("%05d", 42)                                     // "00042"

// спецификаторы:
// %s — string
// %d — целое число
// %f — float (%.Nf — N знаков после запятой)
// %x — hex (нижний регистр)
// %X — hex (верхний регистр)
// %b — binary
// %o — octal
// %% — литеральный %
```

## std/json

Парсинг и сериализация JSON. На embedded может быть недоступен — зависит от размера flash.

```typescript
import { JSON } from "std/json"
```

### Функции

```typescript
JSON.parse<T>(s: string): T throws ParseError
JSON.stringify(val: T): string
JSON.stringify(val: T, indent: number): string  // pretty-print с отступом indent пробелов
```

**`JSON.parse<T>`** десериализует строку в тип `T`. Тип `T` должен быть:
- примитивом (`string`, `boolean`, `number`, `i32`, `f64`, ...)
- классом с публичными полями (компилятор генерирует десериализатор)
- массивом или `Map<string, V>` из поддерживаемых типов

При невалидном JSON бросает `ParseError`:

```typescript
import { JSON, ParseError } from "std/json"

try {
    const user = JSON.parse<User>('{"name":"Alice","age":30}')
    console.log(user.name)  // Alice
} catch (e: ParseError) {
    console.log("bad json:", e.message)
}

const json = JSON.stringify(user)          // '{"name":"Alice","age":30}'
const pretty = JSON.stringify(user, 2)    // форматированный с отступом 2
```

**Ограничения типов:**
- `undefined` отсутствует — поля с `null` в JSON маппятся в `null`
- Приватные поля класса в JSON не включаются
- Цикличные ссылки (`Arc<T>` указывающий сам на себя) — runtime error при stringify

**Платформа:**
- Desktop/server — всегда доступен
- Embedded — ошибка компилятора при импорте `std/json` на платформах с `flash < 16KB`; использовать минимальный парсер вручную или `@tsc/json-nano` из реестра

## std/url

Парсинг и построение URL. Работает на всех платформах — URL-парсинг это разбор строки, не требует OS или сети.

`URLSearchParams` с мутацией (`.set()`, `.append()`) использует внутренний `Map` — подчиняется стандартным правилам аллокатора: на `allocator: "none"` ошибка компилятора, на `allocator: "static"` требует compile-time capacity.

```typescript
import { URL, URLSearchParams } from "std/url"
```

```typescript
const u = new URL("https://example.com/path?foo=bar#hash")
u.href       // string — полный URL
u.protocol   // "https:"
u.host       // "example.com"
u.pathname   // "/path"
u.search     // "?foo=bar"
u.hash       // "#hash"
u.origin     // "https://example.com"

u.searchParams.get("foo")    // "bar"
u.searchParams.set("baz", "1")
u.searchParams.delete("foo")
u.searchParams.has("baz")    // true
u.searchParams.toString()    // "baz=1"

// Итерация параметров
for (const [key, val] of u.searchParams) { ... }

// Новый URL на основе базового
const abs = new URL("/other", "https://example.com")  // https://example.com/other
```

`URLSearchParams` можно использовать отдельно:
```typescript
const params = new URLSearchParams("a=1&b=2")
params.get("a")   // "1"
params.append("c", "3")
params.toString() // "a=1&b=2&c=3"

// Итерация — те же пары [key, value], что у u.searchParams;
// объект заимствуется на тело цикла (мутация внутри — ошибка borrow-чекера)
for (const [key, val] of params) { ... }
```

## std/blob

Типы для бинарных данных с MIME-типом. Нужны для `FormData` и HTTP-ответов с бинарным телом. Только desktop/server.

`Blob` в TSClang — in-memory struct, данные уже в памяти. Поэтому `text()` и `toString()` синхронны, в отличие от JS где `blob.text()` возвращает `Promise<string>` (lazy стриминг).

```typescript
import { Blob, File } from "std/blob"
```

```typescript
// Blob — бинарные данные + MIME-тип
const b = new Blob([buf], { type: "image/png" })
b.data            // Buffer — байты
b.type            // string — MIME-тип
b.size            // number — размер в байтах
b.arrayBuffer()   // Buffer — те же байты (zero-copy alias)
b.text()          // string — интерпретирует байты как UTF-8
b.toString()      // string — синоним text(); работает в template literals и конкатенации
b.slice(0, 100)   // Blob — view на часть данных (zero-copy, без копии)
b.slice(0, 100, "image/png")  // Blob с другим MIME-типом

// File — Blob с именем файла
const f = new File([buf], "photo.png", { type: "image/png" })
f.name      // "photo.png"
f.data      // Buffer
f.type      // "image/png"
f.size      // number
```

C-layout:
```c
typedef struct {
    Buffer data;   // { u8* ptr, size_t len }
    String type;   // MIME-тип
} Blob;

typedef struct {
    Blob   base;
    String name;   // имя файла
} File;
```

## std/formdata

Построение и разбор `multipart/form-data`. Нужен для отправки форм и файлов через HTTP. Только desktop/server.

```typescript
import { FormData } from "std/formdata"
```

```typescript
const fd = new FormData()

// append — перегрузки:
fd.append("name", "Alice")            // string-поле
fd.append("data", buf)                // Buffer — бинарное поле
fd.append("file", blob)               // Blob
fd.append("upload", file)             // File — с именем файла

// перезапись поля (в отличие от append — заменяет все значения с этим именем)
fd.set("name", "Bob")

// чтение
fd.get("name")      // string | Blob | null — первое значение
fd.getAll("name")   // (string | Blob)[]  — все значения поля
fd.has("name")      // boolean
fd.delete("name")   // void

// итерация
for (const [name, value] of fd) {
    // value: string | Buffer | Blob | File
}
```

Получение FormData из входящего HTTP-запроса:
```typescript
const req = await server.accept()
const fd = await req.formData()   // parses multipart/form-data body
```

Получение Blob из HTTP-ответа:
```typescript
const res = await fetch(url)
const blob = await res.blob()   // Buffer + Content-Type → Blob
```

## std/regex

NFA-based движок регулярных выражений. Гарантированное O(n×m) время — нет catastrophic backtracking, нет ReDoS.

```typescript
import { Regex, Match } from "std/regex"

const re = new Regex("\\d{3}-\\d{4}")   // backslash экранируется в обычной строке
const re = /\d{3}-\d{4}/              // литеральный синтаксис — эквивалентно, экранирование не нужно
const m: Match | null = re.match("тел: 123-4567")

if (m != null) {
    m.value       // "123-4567" — всё совпадение
    m.start       // number — байтовая позиция начала
    m.end         // number — байтовая позиция конца
    m.group(1)    // string | null — capture group
}

re.test("123-4567")          // boolean — есть ли совпадение
re.findAll("text")           // Match[] — все совпадения
re.replace("text", "repl")  // string — первая замена
re.replaceAll("text", "r")  // string — все замены
re.split("a,b,,c")          // string[] — разбивка по паттерну
```

**Поддерживаемый синтаксис:**

| Синтаксис | Поддержка |
|-----------|-----------|
| `.` `*` `+` `?` `{n}` `{n,m}` | ✅ |
| `[abc]` `[^abc]` `[a-z]` | ✅ |
| `^` `$` `\b` `\B` | ✅ |
| `\d` `\w` `\s` и инверсии `\D` `\W` `\S` | ✅ |
| `(группы)` `(?:non-capturing)` | ✅ |
| Alternation `a\|b` | ✅ |
| Named groups `(?P<name>...)` | ✅ |
| Backreferences `\1` `\2` | ❌ compile error: use `@tsc/pcre` |
| Lookahead `(?=...)` `(?!...)` | ❌ compile error: use `@tsc/pcre` |
| Lookbehind `(?<=...)` `(?<!...)` | ❌ compile error: use `@tsc/pcre` |
| Unicode categories `\p{L}` | ❌ compile error: use `@tsc/pcre` |

Несовместимые конструкции — ошибка компилятора с hint на `@tsc/pcre`.

**Платформы:** все включая embedded (≈5KB скомпилированного кода, нет heap-требований).

---

## std/random

`Math.random()` остаётся как JS-совместимое легаси. `std/random` — полноценный типизированный API.

Единственный метод `next<T>` — тип параметра диктует поведение:

```typescript
rng.next<i32>()           // случайный i32 (весь диапазон)
rng.next<i16>(0, 100)     // i16 в [0, 100)
rng.next<u8>(0, 255)      // u8 в [0, 255)
rng.next<f64>()           // f64 в [0.0, 1.0)
rng.next<f32>(0.0, 5.0)   // f32 в [0.0, 5.0)
rng.next<boolean>()       // boolean
rng.next<u8[]>(16)        // u8[] длиной 16
rng.next<i32[]>(10)       // i32[] длиной 10

rng.shuffle(arr)          // перемешать массив на месте
rng.pick<T>(arr)          // T | null — случайный элемент массива
```

### Random (все платформы)

```typescript
import { Random } from "std/random"

const rng = new Random()            // auto-seed из OS энтропии (desktop/server)
                                    // на embedded — ошибка компилятора
const rng = new Random(42)          // фиксированный seed — воспроизводимо (все платформы)

const a = rng.next<i32>(0, 100)
```

### SecureRandom — криптографически стойкий (desktop/server)

```typescript
import { SecureRandom } from "std/random"

const secure = new SecureRandom()
const key = secure.next<u8[]>(32)   // 32 случайных байта из OS
// на embedded — ошибка компилятора
```

### HardwareRandom — аппаратный источник (embedded)

```typescript
import { HardwareRandom } from "std/random"

const hw = new HardwareRandom()     // ADC шум, аппаратный RNG, таймер
const seed = hw.next<u32>()         // получить seed из железа
const rng = new Random(seed)        // использовать как seed для Random
// на desktop/server — ошибка компилятора
```

## Arena

Bump-аллокатор (#399 stage 3) — аренная стратегия памяти: объекты выдаются
указателем курсора, отдельный `free` невозможен by design, всё сразу
освобождается `reset()`. Профили: игровые фреймы/уровни, видео-буферы,
компиляторы (design-документ `allocator-attribution.md` §4).

```typescript
const frame = Arena.new(1024)  // арена ёмкостью 1024 байта
frame.used()                   // usize — сколько выдано курсором
frame.reset()                  // void — курсор в 0, все блоки с этого момента брошены
```

Семантика:

- `Arena.new(cap: usize): Arena` — значение-структура (`tsc_arena_*` в runtime);
  desktop/backing через `tsc_malloc` (виден в `tsc_debug_live_heap`).
- `arena.alloc` происходит на `new X()` класса с `@arena(name)` — см. 07-classes.
- `reset()` — единственный способ вернуть память; частичный free отсутствует.
  Ручной reset ONLY: арена не привязана к скоупу и не «владееет» объектами.
- OOM арены — `panic[E403]` (fail-fast, как все runtime-аллокации), не throws-путь.
- Мутации курсора пересекают границы функций только как `Mut<Arena>`:
  `reset()` на by-value `Arena`-параметре — `E412` (копия курсора молча
  развела бы аллокации вызываемого и вызывающего); чтение `used()` — можно.
- Модули (#402): арена — обычный module-level value; владелец объявляет и
  экспортирует, импортёры видят ту же арену (renamed static global по
  ссылке). `reset()`/`used()` и `new X()` арена-классов эмитят C-имя
  (`<prefix>_<name>`) через `_cAlias` символа — см. 12-modules «Арена в
  модулях».

Платформы:

| allocator | `Arena.new(cap)` |
|-----------|------------------|
| heap/default | `tsc_malloc`-бэкграунд, `cap` любое `usize`-выражение |
| static | BSS-бэкграунд: требуется литеральный `N`; `Arena.new(N)` → `static uint8_t _arena_*_buf[N]` + `tsc_arena_at`. Нелитеральный размер — `E301` (ёмкость статического буфера должна быть известна на компиляции, как `new Map<K,V>(N)` на static) |

## Legacy Date (desktop only)

Для совместимости с TypeScript. Рекомендуется использовать `std/temporal` для новых проектов.

```typescript
const now = Date.now()           // number — milliseconds since epoch
const d = new Date()             // current date/time
const d2 = new Date(1700000000000) // from timestamp

d.getFullYear()    // number
d.getMonth()       // number (0-11)
d.getDate()        // number (1-31)
d.getHours()       // number (0-23)
d.getMinutes()     // number
d.getSeconds()     // number
d.getMilliseconds() // number
d.getTime()        // number — timestamp
d.toISOString()    // string — "2024-01-15T12:30:00.000Z"
d.toLocaleDateString() // string
d.toLocaleTimeString() // string
d.toString()       // string
d.toTimeString()   // string
d.toDateString()   // string

d.setFullYear(y)   // etc.
d.setMonth(m)
d.setDate(d)
d.setHours(h)
d.setMinutes(m)
d.setSeconds(s)
```

## std/temporal

Полноценная замена legacy `Date`. Основан на TC39 Temporal proposal. Все объекты **иммутабельны**. Месяцы **1-based** (январь = 1).

```typescript
import { PlainDate, PlainTime, PlainDateTime, Instant, ZonedDateTime, Duration, Now } from "std/temporal"
```

### PlainDate

```typescript
const d = PlainDate.from("2024-03-20")
const d = new PlainDate(2024, 3, 20)    // year, month (1-12), day

d.year    // i32 — 2024
d.month   // i32 — 3 (март, 1-based!)
d.day     // i32 — 20
d.dayOfWeek  // i32 — 1=пн, 7=вс

d.add({ days: 10 })           // PlainDate
d.subtract({ months: 1 })     // PlainDate
d.until(other)                // Duration
d.since(other)                // Duration
d.toString()                  // "2024-03-20"
```

### PlainTime

```typescript
const t = PlainTime.from("14:30:00")
const t = new PlainTime(14, 30, 0)      // hour, minute, second

t.hour    // i32
t.minute  // i32
t.second  // i32

t.add({ hours: 2 })           // PlainTime
t.toString()                  // "14:30:00"
```

### PlainDateTime

```typescript
const dt = PlainDateTime.from("2024-03-20T14:30:00")
const dt = new PlainDateTime(2024, 3, 20, 14, 30, 0)

dt.date   // PlainDate
dt.time   // PlainTime
dt.year   // i32
dt.month  // i32
dt.day    // i32
dt.hour   // i32
dt.minute // i32
dt.second // i32

dt.add({ days: 1, hours: 2 })  // PlainDateTime
dt.until(other)                // Duration
dt.toString()                  // "2024-03-20T14:30:00"
```

### Instant

```typescript
const i = Instant.from("2024-03-20T14:30:00Z")
const i = Now.instant()         // текущий момент

i.epochSeconds      // i64
i.epochMilliseconds // i64
i.epochNanoseconds  // i64

i.add({ hours: 1 })    // Instant
i.until(other)         // Duration
i.toString()           // "2024-03-20T14:30:00Z"
```

### Duration

```typescript
const dur = Duration.from({ years: 1, months: 2, days: 3, hours: 4 })

dur.years   // i32
dur.months  // i32
dur.days    // i32
dur.hours   // i32
dur.minutes // i32
dur.seconds // i32

dur.total("hours")   // f64 — всё в часах
dur.toString()       // "P1Y2M3DT4H"
```

### ZonedDateTime (только desktop/server)

```typescript
import { ZonedDateTime } from "std/temporal"

const zdt = ZonedDateTime.from("2024-03-20T14:30:00[Europe/Moscow]")
const zdt = Now.zonedDateTime("Europe/Moscow")  // текущее время в timezone

zdt.timeZone  // string — "Europe/Moscow"
zdt.offset    // string — "+03:00"
zdt.toPlainDateTime()   // PlainDateTime (без timezone)
zdt.toInstant()         // Instant

// на embedded — ошибка компилятора (нет tzdata)
```

### Now

```typescript
Now.instant()                      // Instant — текущий момент UTC
Now.plainDate()                    // PlainDate — сегодня (системный timezone)
Now.plainTime()                    // PlainTime — текущее время
Now.plainDateTime()                // PlainDateTime
Now.zonedDateTime("Europe/Moscow") // ZonedDateTime (desktop/server only)
```

## std/hal

Hardware Abstraction Layer — платформо-независимые интерфейсы для работы с железом. Доступен на всех платформах: на embedded реализуется через `declare module "std/hal"` в platform profile, на desktop — mock-реализация для тестирования библиотек без железа.

| Компонент | Где | Содержимое |
|-----------|-----|------------|
| Интерфейсы | `std/hal` (stdlib) | GPIO, UART, SPI, I2C — без реализации |
| Реализации | Platform profile | `declare module "std/hal" { ... }` |

Библиотеки импортируют интерфейсы из `std/hal`, platform profile предоставляет конкретные реализации для железа.

```typescript
import { GPIO, UART, SPI, I2C, PinMode } from "std/hal"
```

**Интерфейсы:**

```typescript
export enum PinMode { Input, Output, InputPullup }

export interface GPIO {
    pinMode(pin: u8, mode: PinMode): void
    digitalWrite(pin: u8, value: boolean): void
    digitalRead(pin: u8): boolean
}

export interface UART {
    begin(baud: u32): void
    write(data: Ref<u8[]>): void
    read(): u8
    available(): boolean
}

export interface SPI {
    begin(): void
    transfer(data: u8): u8
}

export interface I2C {
    begin(): void
    write(addr: u8, data: Ref<u8[]>): boolean
    read(addr: u8, buf: Mut<u8[]>, len: u8): boolean
}
```

Platform profile предоставляет реализацию через `declare module "std/hal" { ... }` — подробнее в [Platform Profile → Структура пакета](../13-build/13-build.md).

Библиотека написанная через `std/hal` портируется на любую платформу сменой профиля — без изменения кода.

---

## std/threads

Только для desktop/server — на embedded ошибка компилятора (нет OS scheduler).

Подробное описание API — в разделе [Concurrency → Threads (std/threads)](#2-threads-stdthread----продвинутый-уровень).

```typescript
import { Thread, channel } from "std/threads"
```

## std/reactive

Только для **desktop** — на embedded ошибка компилятора (нет heap-async).

Реактивность с явными зависимостями (explicit-deps, React-style). Auto-tracking (Vue/SolidJS) не поддерживается — требует interior mutability в `get()`, что нарушает гарантии `Arc<T>`.

```typescript
import { signal, computed, effect } from "std/reactive"
```

### Signal\<T\>

Реактивное значение. Владелец хранит `Signal<T>` owned, дочерние компоненты получают `Ref<Signal<T>>` или `Mut<Signal<T>>` для подписки.

```typescript
class CounterStore {
    count:   Signal<i32>   = signal(0)
    name:    Signal<string> = signal("Alice")
    doubled: Signal<i32>   = computed([this.count], () => this.count.get() * 2)

    mut increment(): void { this.count.set(this.count.get() + 1) }
    mut rename(n: string): void { this.name.set(n) }
}
```

### effect

Регистрирует функцию-подписчик. Принимает явный список зависимостей (`Mut<Signal<any>>[]`), вызывает `fn` сразу и при каждом изменении любой зависимости.

```typescript
let store = new CounterStore()

effect([store.count, store.name], () => {
    console.log(`${store.name.get()}: ${store.count.get()} (x2 = ${store.doubled.get()})`)
})
// → сразу: "Alice: 0 (x2 = 0)"

store.increment()  // → "Alice: 1 (x2 = 2)"
store.rename("Bob") // → "Bob: 1 (x2 = 2)"
```

### computed

Производное реактивное значение. Пересчитывается при изменении зависимостей:

```typescript
let doubled = computed([store.count], () => store.count.get() * 2)
// doubled — Signal<i32>, можно передавать как Ref<Signal<i32>>
```

### Реализация (std/reactive.tsc)

```typescript
export class Signal<T> {
    private value: T
    private subscribers: Array<() => void> = []

    constructor(initial: T) { this.value = initial }

    get(): T { return this.value }

    mut set(v: T): void {
        this.value = v
        this.subscribers.forEach(fn => fn())
    }

    mut subscribe(fn: () => void): void {
        this.subscribers.push(fn)
    }
}

export function signal<T>(initial: T): Signal<T> {
    return new Signal(initial)
}

export function effect(deps: Mut<Signal<any>>[], fn: () => void): void {
    deps.forEach(dep => dep.subscribe(fn))
    fn()
}

export function computed<T>(deps: Mut<Signal<any>>[], fn: () => T): Signal<T> {
    let result = signal(fn())
    effect(deps, () => result.set(fn()))
    return result
}
```

> **Отличие от Vue:** в TSClang зависимости указываются явно (`effect([a, b], fn)`). Пропущенная зависимость не вызовет перезапуск — это намеренное ограничение: нет магии, нет interior mutability, чистая библиотека без поддержки компилятора.

### async внутри effect — запрещено

Callback `effect` является **синхронным**. `await` внутри него — **ошибка компилятора**:

```typescript
// ❌ Ошибка компилятора: await inside effect callback
effect([store.url], () => {
    const data = await fetch(store.url.get())  // ← error: await in sync context
    store.data.set(data)
})
```

Причина: `effect` вызывает callback синхронно при регистрации и при каждом изменении зависимости. Реактивный граф не является async-aware — нет механизма подождать завершения асинхронного callback.

**Паттерн async-reactive** — запускать async-логику через `signal.subscribe` и управлять ею вручную:

```typescript
// ✅ Правильный паттерн: async не внутри effect
async function loadData(url: string): Promise<void> {
    const data = await fetch(url)
    store.data.set(await data.json<ResponseData>())
}

// Регистрируем синхронный триггер, который запускает async
effect([store.url], () => {
    loadData(store.url.get())   // запускаем async, не ждём
})

// ✅ Или через явный subscribe с AbortController для отмены предыдущего запроса
let controller: AbortController | null = null
store.url.subscribe(() => {
    if (controller != null) controller.abort()
    controller = new AbortController()
    loadData(store.url.get(), controller.signal)
})
```

## std/libc

Базовые C bindings — функции стандартной C-библиотеки. Доступны на всех платформах, но subset зависит от `declare module "std/libc"` в platform profile.

```typescript
import { 
    printf, fprintf, sprintf, snprintf,
    malloc, free, realloc,
    memcpy, memset, memcmp, memmove,
    strlen, strcpy, strcat, strcmp, strncmp,
    fopen, fclose, fread, fwrite, fseek, ftell, FILE
} from "std/libc"
```

### Memory

```typescript
malloc(size: usize): Mut<u8> | null           // выделить память, null при OOM
free(ptr: Mut<u8>): void                       // освободить память
realloc(ptr: Mut<u8>, size: usize): Mut<u8> | null  // изменить размер

memcpy(dest: Mut<u8[]>, src: Ref<u8[]>, n: usize): void   // копировать n байт
memset(dest: Mut<u8[]>, c: u8, n: usize): void            // заполнить n байт значением c
memcmp(a: Ref<u8[]>, b: Ref<u8[]>, n: usize): i8          // сравнить n байт, -1/0/1
memmove(dest: Mut<u8[]>, src: Ref<u8[]>, n: usize): void  // копировать с перекрытием
```

### Strings

```typescript
strlen(s: Ref<string>): usize                  // длина строки в байтах
strcpy(dest: Mut<u8[]>, src: Ref<string>): void        // копировать строку
strcat(dest: Mut<u8[]>, src: Ref<string>): void        // конкатенировать строки
strcmp(a: Ref<string>, b: Ref<string>): i8             // сравнить строки, -1/0/1
strncmp(a: Ref<string>, b: Ref<string>, n: usize): i8  // сравнить первые n байт
```

### I/O

```typescript
type FILE = opaque                             // opaque file handle

fopen(path: string, mode: string): Ref<FILE> | null  // открыть файл
fclose(file: Ref<FILE>): i32                          // закрыть файл
fread(buf: Mut<u8[]>, size: usize, n: usize, file: Ref<FILE>): usize  // читать
fwrite(buf: Ref<u8[]>, size: usize, n: usize, file: Ref<FILE>): usize  // писать
fseek(file: Ref<FILE>, offset: i64, whence: i32): i32  // переместить указатель
ftell(file: Ref<FILE>): i64                            // текущая позиция
```

### Variadic functions и Scalar

C variadic функции (`printf`, `fprintf` и др.) принимают произвольное число аргументов. Для типизации используется `Scalar`:

```typescript
export type Scalar = i8 | u8 | i16 | u16 | i32 | u32 | i64 | u64
                   | f32 | f64 | number | usize | string | Ref<u8[]>

declare function printf(fmt: string, ...args: Scalar[]): i32
declare function fprintf(stream: Ref<FILE>, fmt: string, ...args: Scalar[]): i32
declare function sprintf(buf: Mut<u8[]>, fmt: string, ...args: Scalar[]): i32
declare function snprintf(buf: Mut<u8[]>, n: usize, fmt: string, ...args: Scalar[]): i32
```

```typescript
import { printf, Scalar } from "std/libc"

printf("%d", 42)                    // ✅
printf("%s %d", "age:", 25)         // ✅
printf("%zu", buf.length)           // ✅ usize

printf("%d", user)                  // ❌ ошибка: User не Scalar
printf("%d", [1, 2, 3])             // ❌ ошибка: i32[] не Scalar
printf("%d", null)                  // ❌ ошибка: null не Scalar
```

**`Scalar` допустим только как тип параметра.** Как тип переменной — ошибка компилятора.

### Platform-specific subset

Platform profile декларирует доступный subset через `declare module "std/libc"`:

```typescript
// @nes/platform/index.d.tsc — только базовые функции
declare module "std/libc" {
    function memcpy(dest: Mut<u8[]>, src: Ref<u8[]>, n: usize): void
    function memset(dest: Mut<u8[]>, c: u8, n: usize): void
    function strlen(s: Ref<string>): usize
    // malloc — не декларируется → ошибка при импорте
    // printf — не декларируется → cc65 имеет cprintf, не printf
}
```

При попытке импортировать недекларированную функцию:

```typescript
import { malloc } from "std/libc"   // ❌ ошибка: malloc не задекларирован в профиле платформы
```

## std/avr

AVR-specific модуль — доступен только на платформе `avr`. Предоставляет удобные обёртки над регистрами и периферией.

```typescript
import { 
    pinMode, digitalWrite, digitalRead, PinMode,
    delay, delayMicroseconds,
    serialBegin, serialWrite, serialRead, serialAvailable,
    analogRead, analogWrite,
    interruptEnable, interruptDisable
} from "std/avr"
```

### GPIO

```typescript
enum PinMode { Input, Output, InputPullup }

pinMode(pin: u8, mode: PinMode): void      // настроить пин
digitalWrite(pin: u8, value: boolean): void   // записать в пин
digitalRead(pin: u8): boolean                 // прочитать из пина
```

### Timing

```typescript
delay(ms: u32): void                       // задержка в миллисекундах
delayMicroseconds(us: u16): void           // задержка в микросекундах
```

### Serial (UART)

```typescript
serialBegin(baud: u32): void               // инициализировать UART
serialWrite(data: string | u8[]): void     // отправить данные (строка или байты)
serialRead(): u8                           // прочитать байт — блокирующий,
                                           // вызывать только под serialAvailable()
serialAvailable(): boolean                    // есть ли данные (неблокирующий)
```

`serialWrite` — единственная функция std/avr с перегрузкой по типу аргумента:
строка компилируется в PROGMEM-safe `tsc_avr_serial_write_str` (строковые
литералы на AVR живут во flash), массив байтов — в `tsc_avr_serial_write(ptr, len)`.

### ADC и PWM

```typescript
analogRead(pin: u8): u16                   // аналоговое чтение (0-1023)
analogWrite(pin: u8, value: u8): void      // PWM вывод (0-255)
```

### Interrupts

```typescript
interruptEnable(): void                    // включить прерывания (sei)
interruptDisable(): void                   // выключить прерывания (cli)
```

### Использование

```typescript
import { pinMode, digitalWrite, PinMode, delay } from "std/avr"

pinMode(13, PinMode.Output)

while (true) {
    digitalWrite(13, true)
    delay(500)
    digitalWrite(13, false)
    delay(500)
}
```

На других платформах импорт из `std/avr` — ошибка компилятора:

```
error: std/avr is not available on target "desktop"
  this module requires platform: avr
```

## std/nes

NES-specific модуль — доступен только на платформе `nes` (#329). Пилот retro-ввода: опрос контроллеров через регистр `$4016`/`$4017` (strobe + сдвиг 8 бит). Реализация живёт в `runtime_nes.h`, который nes-профиль подставляет через `runtimeHeader` — импорт только регистрирует имена в языке.

```typescript
import { readJoy1, readJoy2, PAD_A, PAD_B, PAD_SELECT, PAD_START,
         PAD_UP, PAD_DOWN, PAD_LEFT, PAD_RIGHT } from "std/nes"

readJoy1(): u8        // состояние порта 1 (бит на кнопку, из масок PAD_*)
readJoy2(): u8        // состояние порта 2
```

`PAD_*` — константы-маски (`u8`): `PAD_A 0x80`, `PAD_B 0x40`, `PAD_SELECT 0x20`, `PAD_START 0x10`, `PAD_UP 0x08`, `PAD_DOWN 0x04`, `PAD_LEFT 0x02`, `PAD_RIGHT 0x01`. Проверка кнопки — побитовым И.

```typescript
import { readJoy1, PAD_A, PAD_START } from "std/nes"

let padState: u8 = 0

function readInput(): void {
    padState = readJoy1()
    if (padState & PAD_A) {
        padState = PAD_START
    }
}
```

Компилируется в вызовы C-функций `readJoy1()`/`readJoy2()` и использование `#define`-масок из `runtime_nes.h` — деклараций в генерируемом C не появляется. Неизвестное имя из `std/nes` не регистрируется — использование даёт обычный `E419` (unknown identifier).

На других платформах импорт из `std/nes` — ошибка компилятора:

```
error[E300]: 'std/nes' requires the nes platform target
```

## std/embedded

Инструменты для embedded платформ: низкоуровневый доступ к памяти, структуры данных без heap, кооперативный планировщик.

```typescript
import { Volatile, pointer, HashMap, StaticMap, Tasks } from "std/embedded"
```

### HashMap\<K, V\>

Хеш-таблица фиксированного размера. Вся память в BSS, никакого heap. Open addressing с linear probing. Ёмкость — аргумент конструктора (compile-time): `new HashMap<K, V>(cap)`.

**Ключи — только `string`**: пробинг построен на `tsc_djb2` + `tsc_string_eq`. Любой другой тип ключа → ошибка компиляции (#364). Значение — любой тип: пара `<K, V>` инстанцирует функции в C-выводе по требованию (раньше существовали только `string → i32`-макросы в runtime.h).

```typescript
import { HashMap } from "std/embedded"

const map = new HashMap<string, i32>(32)
map.set("health", 100)
map.set("ammo", 50)

const hp = map.get("health")   // i32 | null
```

```c
typedef struct {
    String keys[32]; int32_t values[32]; bool used[32];
    size_t capacity; size_t count;
} HashMap_string_i32;

static inline void tsc_hashmap_set_string_i32(HashMap_string_i32 *m, String key, int32_t val) {
    if (m->capacity == 0) return;
    uint32_t h = tsc_djb2(key) % (uint32_t)m->capacity;
    size_t tries = 0;
    while (tries < m->capacity && m->used[h] && !tsc_string_eq(m->keys[h], key)) {
        h = (h + 1) % (uint32_t)m->capacity;
        tries++;
    }
    if (tries == m->capacity) return;
    if (!m->used[h]) { m->used[h] = true; m->keys[h] = key; m->count++; }
    m->values[h] = val;
}

static inline opt_i32 tsc_hashmap_get_string_i32(const HashMap_string_i32 *m, String key) {
    opt_i32 r = {0};
    if (m->capacity == 0) return r;
    uint32_t h = tsc_djb2(key) % (uint32_t)m->capacity;
    size_t tries = 0;
    while (tries < m->capacity && m->used[h] && !tsc_string_eq(m->keys[h], key)) {
        h = (h + 1) % (uint32_t)m->capacity;
        tries++;
    }
    if (tries < m->capacity && m->used[h] && tsc_string_eq(m->keys[h], key)) {
        r.has_value = true;
        r.value = m->values[h];
    }
    return r;
}
// sizeof = N * (sizeof(String) + sizeof(V) + 1) байт; на AVR sizeof(String) = 6
```

API: `set(k, v)`, `get(k) → V | null`, `has(k)`, `delete(k)`.

`delete` — **backward-shift**: удалённый слот не просто помечается свободным (это разорвало бы кластер пробинга — ключи, прошедшие мимо, стали бы недостижимы), а заполняется ближайшей подходящей записью из хвоста кластера.

`tsc_djb2` читает байты ключа через `_tsc_str_get` — на AVR `String`-литералы живут в PROGMEM, прямой dereference `s.data[i]` читает мусор из data-space (а не хеш) и ловился только когда функции перестали инлайниться. Любой код runtime, обходящий `String` побайтово, обязан использовать `_tsc_str_get`.

Ошибки:

```
error[E418]: TypeError: HashMap supports String keys only (djb2 + tsc_string_eq); got 'int32_t'
```

(проверяется до платформенного шлюза E304 — на desktop видна настоящая причина, а не «std/embedded требует embedded target»)

### StaticMap

Compile-time неизменяемая таблица «строка → значение». Конструктор принимает только объектный литерал с константными ключами. Генерируется одна функция поиска `_staticmap_N_get`: switch по бакету `tsc_djb2(key) % N`, внутри бакета — точное сравнение `tsc_string_eq`. Нет struct, нет storage — только код (#363).

```typescript
import { StaticMap } from "std/embedded"

const opcodes = new StaticMap({ "LDA": 0xA9, "STA": 0x8D, "LDX": 0xA2 })
const v = opcodes.get("STA")   // 0x8D
```

```c
static opt_i32 _staticmap_0_get(String key) {
    uint32_t _h = tsc_djb2(key);
    switch (_h % 3) {
        case 2: if (tsc_string_eq(key, STR_LIT("LDA"))) return (opt_i32){true, 0xA9};
                if (tsc_string_eq(key, STR_LIT("STA"))) return (opt_i32){true, 0x8D}; break;
        case 1: if (tsc_string_eq(key, STR_LIT("LDX"))) return (opt_i32){true, 0xA2}; break;
    }
    return (opt_i32){false, 0};
}
```

Только `.get` — StaticMap неизменяем. Мутаторы (`set`/`has`/`delete`/`clear`) → ошибка компиляции:

```
error[E418]: TypeError: StaticMap is a compile-time constant; '.set' is not supported — use HashMap<K, V> for a mutable map
```

Runtime-ключ в литерале (обращение к переменной) → E418 `StaticMap keys must be compile-time string literals`.

### Tasks\<N\>

Кооперативный round-robin планировщик. Фиксированный пул слотов в BSS, никакого heap.
Используй `@static const tasks` — доступен из любой задачи без передачи параметров.

```typescript
import { Tasks } from "std/embedded"
import { KeyEvent } from "std/keys"

@static const tasks = new Tasks<8>()

@static async function musicTask(): Promise<void> {
    await playMusic()
    tasks.remove(musicTask)
    tasks.add(blinkTask)
}

@static async function blinkTask(): Promise<void> {
    while (true) {
        GPIO.write(13, true)   // встроенный LED Uno
        await sleep(500)
        GPIO.write(13, false)
        await sleep(500)
    }
}

// Ввод на embedded — паттерн #330: ISR драйвера клавиатуры наполняет
// Channel<KeyEvent>, задача опрашивает канал (keyboard.* — E300 на AVR)
const keys = new Channel<KeyEvent>(8)

@static async function inputTask(): Promise<void> {
    while (true) {
        const ev = keys.tryReceive()
        if (ev != null) handleKey(ev.code)
        await sleep(10)
    }
}

async function main(): Promise<void> {
    tasks.add(musicTask)
    tasks.add(blinkTask)
    tasks.add(inputTask)
    tasks.run()
}
```

**API:**

```typescript
tasks.add(fn)     // добавить задачу
tasks.remove(fn)  // удалить задачу
tasks.run()       // запустить бесконечный loop (blocking)
tasks.stop()      // остановить loop
```

**Правила:**
- `N` — compile-time константа, все слоты резервируются в BSS
- Превышение N → ошибка компилятора
- Задача завершилась (дошла до конца) — слот освобождается автоматически
- `tasks.add` во время `run()` — корректно, задача подхватится на следующем тике
- `@static` обязателен для задач на `allocator: "static"` / `"none"`

**C-output:**

```c
typedef struct {
    TaskFn  fns[8];
    void*   ctx[8];
    uint8_t active[8];
    uint8_t count;
} Tasks_8;

static Tasks_8 _tasks;

void Tasks_run(Tasks_8* t) {
    while (1) {
        for (uint8_t i = 0; i < t->count; i++) {
            if (t->active[i]) t->fns[i](t->ctx[i]);
        }
    }
}
```

**Память:** `Tasks<N>` = N × 5 байт в BSS (на AVR). `Tasks<8>` = 40 байт.

---

### Volatile\<T\>

Низкоуровневый доступ для embedded платформ — `Volatile<T>` для MMIO и `pointer<T>` для маппинга адресов.

```typescript
import { Volatile, pointer } from "std/embedded"
```

### Volatile\<T\>

Гарантирует что каждое чтение/запись доходит до памяти (не кэшируется в регистр процессора). Транслируется в `volatile T*` в C.

```typescript
type UartRegs = {
    dr:        Volatile<u32>   // Data Register
    sr:        Volatile<u32>   // Status Register
    _reserved: u32[4]          // пропуск памяти
    fr:        Volatile<u32>   // Flag Register
}

const UART0 = pointer<UartRegs>(0x101f1000)

UART0.dr.write(0x41)              // C: *(volatile uint32_t*)0x101f1000 = 0x41
const status = UART0.fr.read()    // C: *(volatile uint32_t*)0x101f1018
```

> `Volatile<T>` ≠ `Atomic<T>`: атомики используют инструкции синхронизации которые периферия не понимает. Для MMIO регистров — только `Volatile<T>`.

Две гарантии `Volatile<T>`:
1. **No cache** — каждое чтение/запись физически идёт на шину
2. **No reordering** — компилятор не переставляет инструкции относительно друг друга

### pointer\<T\>

Маппинг типа на физический адрес:

```typescript
const UART0 = pointer<UartRegs>(0x101f1000)
```

### MMIO-регистры через declare const

Альтернативный способ — декларация регистров напрямую:

```typescript
// avr/io.d.tsc
declare const PORTB: Mut<u8>   // read/write register — 0x25
declare const DDRB:  Mut<u8>   // direction register  — 0x24
declare const PINB:  Ref<u8>   // read-only input pin — 0x23
```

Компилятор генерирует volatile C макрос:

```c
#define PORTB (*(volatile uint8_t*)0x25)
#define DDRB  (*(volatile uint8_t*)0x24)
#define PINB  (*(const volatile uint8_t*)0x23)
```

**Полный пример ATmega328p:**

```typescript
// @avr/platform/registers.d.tsc

// I/O ports
declare const PORTB: Mut<u8>   // Port B data
declare const PORTC: Mut<u8>   // Port C data
declare const PORTD: Mut<u8>   // Port D data

declare const DDRB: Mut<u8>    // Port B data direction
declare const DDRC: Mut<u8>    // Port C data direction
declare const DDRD: Mut<u8>    // Port D data direction

declare const PINB: Ref<u8>    // Port B input pins
declare const PINC: Ref<u8>    // Port C input pins
declare const PIND: Ref<u8>    // Port D input pins

// Timer 0
declare const TCCR0A: Mut<u8>  // Timer/Counter Control Reg A
declare const TCCR0B: Mut<u8>  // Timer/Counter Control Reg B
declare const TCNT0: Mut<u8>   // Timer/Counter value
declare const OCR0A: Mut<u8>   // Output Compare A
declare const OCR0B: Mut<u8>   // Output Compare B

// Timer 1
declare const TCCR1A: Mut<u8>
declare const TCCR1B: Mut<u8>
declare const TCNT1: Mut<u16>  // 16-bit timer
declare const OCR1A: Mut<u16>
declare const ICR1: Mut<u16>

// UART
declare const UDR0: Mut<u8>    // UART data register
declare const UCSR0A: Mut<u8>  // UART status A
declare const UCSR0B: Mut<u8>  // UART status B
declare const UBRR0: Mut<u16>  // UART baud rate

// ADC
declare const ADMUX: Mut<u8>   // ADC multiplexer
declare const ADCSRA: Mut<u8>  // ADC control
declare const ADCL: Ref<u8>    // ADC result low
declare const ADCH: Ref<u8>    // ADC result high
```

**Использование:**

```typescript
// Включить pin 5 как выход
DDRB |= (1 << 5)

// Включить светодиод
PORTB |= (1 << 5)

// Выключить
PORTB &= ~(1 << 5)

// Прочитать pin
if (PINB & (1 << 3)) {
    // pin 3 high
}
```

## HAL реализация в platform profile

Platform profile реализует интерфейсы `std/hal` для конкретного железа через `declare module "std/hal"`.

```typescript
// @avr/platform/hal.d.tsc

declare module "std/hal" {
    // AVR implementation of GPIO

    function pinMode(pin: u8, mode: PinMode): void {
        if (pin < 8) {
            if (mode == PinMode.Output) {
                DDRD |= (1 << pin)
            } else {
                DDRD &= ~(1 << pin)
                if (mode == PinMode.InputPullup) {
                    PORTD |= (1 << pin)
                }
            }
        } else if (pin < 14) {
            const offset = pin - 8
            if (mode == PinMode.Output) {
                DDRB |= (1 << offset)
            } else {
                DDRB &= ~(1 << offset)
                if (mode == PinMode.InputPullup) {
                    PORTB |= (1 << offset)
                }
            }
        }
    }
    
    function digitalWrite(pin: u8, value: boolean): void {
        if (pin < 8) {
            if (value) PORTD |= (1 << pin)
            else PORTD &= ~(1 << pin)
        } else if (pin < 14) {
            const offset = pin - 8
            if (value) PORTB |= (1 << offset)
            else PORTB &= ~(1 << offset)
        }
    }
    
    function digitalRead(pin: u8): boolean {
        if (pin < 8) return (PIND & (1 << pin)) != 0
        if (pin < 14) return (PINB & (1 << (pin - 8))) != 0
        return false
    }
}
```

Библиотеки импортируют интерфейсы из `std/hal`, platform profile предоставляет реализации:

```typescript
// @mylib/lcd/index.tsc
import { GPIO, PinMode } from "std/hal"

export class Lcd {
    constructor(
        private gpio: GPIO,
        private rs: u8,
        private en: u8,
        private d4: u8,
        private d5: u8,
        private d6: u8,
        private d7: u8
    ) {}
    
    init(): void {
        this.gpio.pinMode(this.rs, PinMode.Output)
        this.gpio.pinMode(this.en, PinMode.Output)
        this.gpio.pinMode(this.d4, PinMode.Output)
        this.gpio.pinMode(this.d5, PinMode.Output)
        this.gpio.pinMode(this.d6, PinMode.Output)
        this.gpio.pinMode(this.d7, PinMode.Output)
    }
    
    print(text: string): void {
        for (const c of text) {
            this.writeChar(c)
        }
    }
    
    private writeChar(c: u8): void {
        // Use GPIO to send data...
    }
}
```

**Преимущества HAL:**

| Без HAL | С HAL |
|---------|-------|
| `PORTB |= (1 << 5)` — AVR-specific | `gpio.digitalWrite(13, true)` — portable |
| Библиотека знает про регистры | Библиотека абстрагирована от железа |
| Перенос → переписывание | Перенос → смена platform profile |

**Библиотека `@mylib/lcd` работает на:**
- AVR (Arduino) — через `@avr/platform`
- ARM (STM32) — через `@arm/platform`
- Desktop (тесты) — через `@desktop/platform` mock
