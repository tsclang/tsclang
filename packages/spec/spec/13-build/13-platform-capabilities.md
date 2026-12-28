# TSClang — Platform Capabilities Design

> Spec status: unverified · #205

> Дата: 2026-06-05 (создание), 2026-06-06 (обновление v3), 2026-06-08 (обновление v4 — posix/strtoll)
> Статус: APPROVED (все открытые вопросы закрыты)

## Приоритет

Этот документ имеет **приоритет** над всеми остальными файлами спецификации (`spec/*.md`) в вопросах platform capabilities: поля `declare platform`, значения `allocator`, `async` (ранее `scheduler`), `usize` (ранее `address_bits`), поведение `Arc<T>`/`Weak<T>`, runtime level, обязательные поля. При расхождении — считать верным этот документ.

## Принцип

Компилятор **не хардкодит** свойства таргетов. Все решения принимаются на основе **capabilities**, которые читаются из `declare platform` в profile-пакете.

## Модель capabilities — финал v4

```
declare platform {
    // Обязательные (с профилем)
    allocator: "heap" | "static"
    async: "libuv" | "state_machine" | "none"

    // Build
    toolchain: "avr-gcc"          // capability профиля, НЕ переопределяется в builds.*
    toolchainFile: "toolchain.cmake"
    include: "include"

    // Hardware
    fpu: false                    // false → f32/f64 запрещены, number требует integer defaultNumber
    bits: 8                       // разрядность CPU
    unaligned_access: false

    // Types
    usize: "u16"                  // явное поле, НЕ выводится из bits

    // Memory
    heap_size: 4096               // опционально: при allocator: "heap"
    stack_size: 256               // компилятор проверяет call graph + stack usage
    ram_size: 2048
    flash_size: 32768

    // Runtime
    os: false                     // false → std/fs, std/net, std/ws запрещены

    // C library capabilities (обязательные)
    posix: false                  // true → POSIX API (clock_gettime, etc.) доступна
    strtoll: false                // true → strtoll() доступна; false → strtol only
}
```

### Desktop default (без профиля)

```
allocator: "heap", async: "libuv", fpu: true, bits: 64,
usize: "u64", max_align: 16, unaligned_access: true, os: true, posix: true, strtoll: true
```

### Профиль-пакет — self-contained

Один `import "@tsclang/avr-platform"` даёт всё: capabilities + build config + C-runtime + TSC-обёртки.

```
@tsclang/avr-platform/
  index.d.tsc          — declare platform { ... }
  include/             — C-заголовки (runtime, HAL)
  src/                 — опционально: TSC-обёртки (import { pinMode } from "avr/gpio")
```

`declare platform` — единый блок: capabilities + build config вместе. Не разделяем.

Профиль-пакет с `type: "platform"` — это **платформа-пакет**: ставится группой `tsclang platform` (не обычным `install`), манифест несёт секцию `platform` с дистрибутивом тулчейнов (`downloads.<os-arch>` с url/sha256/size) и пресетами `builds`/`scripts` — установщик дописывает их в проект по правилам имён (см. 13-build.md, «Подключение к проекту» и «Реестр»). Профиль из установленного пакета **перекрывает одноимённый встроенный** (приоритет: `tsc_packages/` проекта выше built-in).

## Референс полей `declare platform`

### Обязательные поля (с профилем)

| Поле | Тип | Допустимые значения | Описание |
|------|-----|--------------------|----------|
| `allocator` | `string` | `"heap"`, `"static"` | Стратегия аллокации памяти. `"heap"` — стандартный `malloc`/`free`. `"static"` — все объекты в BSS, размеры должны быть compile-time. При `"static"`: `Arc<T>`, `Weak<T>` → compile error; `new X()` без capacity → compile error; `new X(N)` с compile-time N → BSS |
| `async` | `string` | `"libuv"`, `"state_machine"`, `"none"` | Модель async-выполнения. `"libuv"` — event loop через libuv (desktop). `"state_machine"` — C switch-based state machine (embedded). `"none"` — `async function` запрещена |

### Build

| Поле | Тип | Дефолт | Описание |
|------|-----|--------|----------|
| `toolchain` | `string` | — | Имя компилятора (`"avr-gcc"`, `"cc65"`, `"arm-none-eabi-gcc"`). Capability профиля, не переопределяется в `builds.*`. Потребляется: переопределяет имя компилятора для `--emit binary` (вместо `gcc`); резолвится через кеш платформ → PATH (см. 13-build). |
| `toolchainFile` | `string` | — | Путь к CMake toolchain file внутри пакета (без `./`). Потребляется: `--emit cmake` пишет `set(CMAKE_TOOLCHAIN_FILE <путь>)` до `project()`; относительный путь резолвится от каталога профиля (пакет платформы — рядом с `index.d.tsc`). |
| `include` | `string` | `"include"` если директория существует | Путь к директории с C-заголовками внутри пакета. Потребляется: `-I <путь>` в прямых спавнах компилятора (`--emit binary`/`wasm`/`hex`) и `include_directories(<путь>)` в `--emit cmake`. |
| `runtimeHeader` | `string` | — (см. ниже) | Имя C-runtime хедера, который codegen пишет в `#include` первой строкой генерируемого C. Дефолты: `runtime.h`; для target `wasm` — `runtime_wasm.h`. Built-in retro-профили задают свои (`nes` → `runtime_nes.h`, `genesis` → `runtime_genesis.h`, `spectrum` → `runtime_spectrum.h`, #329) — это тонкие платформенные слои: declare-имя (`TSC_NES` и т.п.), MMIO-регистры и периферийные хелперы до include, затем `#include "runtime.h"` общего ядра (один контракт String/console/Writer/timers на все платформы, платформенные ветки — по `TSC_*`-макросам). Только простое имя файла (`runtime_spectrum.h`) — компоненты пути запрещены (значение попадает в генерируемый C как есть). Хедер резолвится через include-path сборки: runtime-директория компилятора, `include` пакета платформы (#277). |

### Hardware

| Поле | Тип | Desktop default | Допустимые значения | Описание |
|------|-----|----------------|--------------------|----------|
| `fpu` | `boolean` | `true` | `true`, `false` | Есть ли FPU. `false` → `f32`/`f64` типы и float-литералы запрещены; `defaultNumber` должен быть integer или decimal (`d8`/`d16`/`d32`/`d64`). |
| `bits` | `u8` | `64` | `8`, `16`, `32`, `64` | Разрядность CPU. Влияет на ширину эмиссии `tsc_out_*` при печати (`i8`/`i16` → 16-битные форматтеры при `bits < 32`, #380; интерполяция строк — long/unsigned long), размер указателей (через `usize`). Печать `i64`/`u64` доступна на любой разрядности — ручная конверсия в runtime без `printf` (#339). |
| `max_align` | `u8` | `16` | степени двойки, ≥1 | `_Alignof(max_align_t)` платформенного libc — гарантия выравнивания блоков `tsc_malloc`. Гейт `@align(N)` над `@heap`: N > max_align → `E412` (#401). Значения профилей: desktop/android/ios 16, arm 8 (AAPCS), ps2 8 (MIPS o32), wasm/wasm32 8, dos 4 (djgpp i386), genesis 2 (m68k), avr*/nes/spectrum 1. |
| `unaligned_access` | `boolean` | `true` | `true`, `false` | Поддерживает ли CPU невыровненный доступ к памяти. `false` → компилятор генерирует побайтовые helper'ы для `@packed`-структур вместо прямого cast. x86-64: `true`; ARM Cortex-M0, AVR, 6502: `false`. **[NOT YET IMPLEMENTED]** |

### Types

| Поле | Тип | Обязательное | Допустимые значения | Описание |
|------|-----|-------------|--------------------|----------|
| `usize` | `string` | Да | `"u8"`, `"u16"`, `"u32"`, `"u64"` | Тип для `usize`. Явное поле, не выводится из `bits`. Покрывает краевые случаи (8086: 16-бит CPU с 20-битной адресацией). |
| `defaultNumber` | `string` | Да | `"f64"`, `"f32"`, `"i8"`, `"i16"`, `"i32"`, `"u8"`, `"u16"`, `"u32"`, `"d8"`, `"d16"`, `"d32"`, `"d64"` | Тип для `number`. Если `fpu: false` — должен быть integer или decimal, иначе compile error. Decimal types (`d8`–`d64`) не требуют FPU — pure integer math. |

### Memory

| Поле | Тип | Обязательное | Описание |
|------|-----|-------------|----------|
| `heap_size` | `u32` | нет (только при `allocator: "heap"`) | Лимит heap в байтах для compile-time проверки: BSS + heap_size + stack ≤ ram_size. |
| `stack_size` | `u32` | нет | Размер стека в байтах. Если задан — компилятор проверяет: (1) суммарный размер локальных переменных в каждой функции ≤ stack_size, (2) worst-case stack depth по call graph (sum locals через цепочку вызовов) ≤ stack_size. Если не задан — проверка отключена. Рекурсия проверяется отдельно через `--strict no-recursion`. |
| `ram_size` | `u32` | нет | Общий размер RAM в байтах. Компилятор проверяет суммарный BSS + stack ≤ ram_size. |
| `flash_size` | `u32` | нет | Размер Flash/ROM в байтах. Компилятор проверяет размер сгенерированного кода. |

### Runtime

| Поле | Тип | Desktop default | Описание |
|------|-----|----------------|----------|
| `os` | `boolean` | `true` | Доступна ли ОС. `false` → `import "std/fs"`, `"std/net"`, `"std/ws"` → compile error. |
| `posix` | `boolean` | `true` | Доступна ли POSIX API. `false` → `clock_gettime`, `CLOCK_MONOTONIC` недоступны; performance.now() → 0. |
| `strtoll` | `boolean` | `true` | Доступна ли `strtoll()`. `false` → используется `strtol()` (32-bit only). |
| `console_uart` | `boolean` | — | Есть ли UART для console output. `true` → console-синк (`tsc_out_*`/`tsc_err_*`) и `process.std*` работают через UART-Writer (USART0 на AVR, semihosting на ARM; #326, #327). |
| `console_baud` | `number` | `9600` | Скорость UART в бодах. Только при `console_uart: true`. |

### Runtime level (выводится из `async`, не отдельное поле)

| `async` | Runtime level | Доступно |
|---------|--------------|----------|
| `"libuv"` | Full | `Error.stack`, `console.trace`, `performance.now()`, full console formatting, libuv event loop |
| `"state_machine"` | Minimal | `console.log` без форматирования, `Error.message` без стека, C switch-based state machine |
| `"none"` | Bare | Только что компилятор сам генерирует. `async function` запрещена. |

## Что удалено / переименовано

| Было | Стало | Почему |
|------|-------|--------|
| `scheduler` | `async` | Точнее отражает суть: модель async-выполнения, не планировщик |
| `"cooperative"` | `"state_machine"` | Точнее: C switch-based state machine |
| `"pool"` allocator | удалён | Pool — реализация heap, не отдельный режим |
| `"none"` allocator | удалён (слит с `"static"`) | Разницы нет: value types не требуют malloc |
| `address_bits` | `usize` (явное поле) | `address_bits` использовался только для usize |
| `no_recursion: true` | `--strict no-recursion` | Рекурсия — код-ограничение, не capability платформы |
| `heap: boolean` | удалён | Дублировал `allocator` |
| `_noFloatTargets` хардкод | → `fpu: false` из профиля | |
| `_retroTargets` хардкод | → комбинация `async`, `os`, `fpu` | |
| `EMBEDDED_TARGETS` хардкод | → capabilities из профиля | |
| `@embedded.noHeap` decorator | удалён | Существующая защита через `allocator` достаточна (2026-06-10) |

## Решения компилятора из capabilities

| Capability | Решение компилятора |
|-----------|-------------------|
| `fpu: false` | Запрещает `f32`/`f64` TypeRef и float-литералы (с точкой или экспонентой). `defaultNumber` должен быть integer или decimal (`d8`/`d16`/`d32`/`d64`). |
| `allocator: "static"` | `new` только с compile-time capacity → BSS. `Arc<T>`, `Weak<T>` → compile error. Env замыканий — из static free-list pool (`TSC_ENV_POOL_SIZE`, см. [06-closures.md](../06-functions/06-closures.md) §6.2). Динамические String живут в ring pool: хранение в long-lived storage (глобал/поле/элемент массива/Map) → warning W017, strict `no-transient-string` → error E421 (см. [03-strings-ownership.md](../03-types/03-strings-ownership.md) § Transient-строки). Heap-литерал (array literal, `Array.of`, `Object.keys`) в теле цикла → warning W018 — alloc/free от ring pool на каждой итерации, hint «hoist if possible» (#406) |
| `allocator: "heap"` | Все виды `new`, `Arc<T>`, `Weak<T>` разрешены |
| `allocator: "heap"` + `heap_size` | Как heap, но compile-time проверка BSS + heap_size + stack ≤ ram_size |
| `async: "none"` | Запрещает `async function` |
| `async: "state_machine"` | Async через C switch-based state machine |
| `async: "libuv"` | Async через libuv event loop |
| `os: false` | Запрещает `import "std/fs"`, `"std/net"`, `"std/ws"` |
| `posix: false` | `clock_gettime` / `CLOCK_MONOTONIC` недоступны; CLI передаёт `-DTSC_NO_POSIX`; `performance.now()` деталь платформы: тик-счётчик (`runtime.h`), на `nes` — счётчик NMI-фреймов (~16.67 мс на кадр, #329) |
| `strtoll: false` | `strtoll()` недоступна; CLI передаёт `-DTSC_NO_STRTOLL`; runtime использует `strtol()` |
| `console_uart: true` | CLI передаёт `-DTSC_CONSOLE_UART` + `-DTSC_CONSOLE_BAUD=N`; console-синк — UART-Writer (`tsc_out_*`/`tsc_err_*` пишут в USART) |
| `console_uart: false` / не задано | Дефолт console-синка определяется платформенным runtime-хедером (#329): desktop/wasm — стандартные потоки платформы; `nes` — документированный **discard** (stdout нет, запись считается успешной — это спекированное поведение, не тихая потеря); `genesis` с `-DSGDK` — `kprintf`, `spectrum` с `-DZ88DK` — z88dk stdio, без toolchain-макросов — discard. Ретаргет — `console.bind(writer)` из TSC |
| `runtimeHeader` задан | Генерируемый C начинается с `#include "<runtimeHeader>"` вместо дефолтного `runtime.h` (`runtime_wasm.h` для target wasm). Выбор файла, а не уровня — уровень runtime по-прежнему выводится из `async` |
| `usize: "u16"` | `usize` → `uint16_t` |
| `stack_size` задан | Проверяет call graph, рекурсия → ошибка с подсказкой про `@stack` |
| `stack_size` не задан | Рекурсия разрешена, warning для async (heap) |

### Runtime level — выводится из `async`

| `async` | Runtime level |
|---------|--------------|
| `"libuv"` | Full: `Error.stack`, `console.trace`, `performance.now()`, full console formatting |
| `"state_machine"` | Minimal: `console.log` без форматирования, `Error.message` без стека |
| `"none"` | Bare: только что компилятор сам генерирует |

Отдельное поле для runtime **level** не нужно — уровень выводится из `async`. Выбор **файла** runtime — поле `runtimeHeader` (см. Build выше): платформа-пакет указывает свой C-runtime хедер (`runtime_spectrum.h`), codegen пишет его в `#include` вместо дефолтного.

### `toolchain` — capability профиля

`toolchain` и `toolchainFile` — часть профиля, не переопределяются в `builds.*` из `tsc.package.json`. Если нужен другой toolchain — форкаешь профиль.

### `builds.*` в `tsc.package.json` — проектные настройки

Поля типа `optimize`, `outDir`, `emit`, `defaultNumber`, `binaryMode`, `stringBufferSize` — это настройки проекта, не capabilities. Они живут в `builds.*` и **не могут** переопределять capabilities из профиля.

## Источники конфигурации и приоритет

### Четыре источника

1. **Desktop default** — встроенный дефолт компилятора (`allocator: "heap"`, `async: "libuv"`, `fpu: true`, `bits: 64`, `usize: "u64"`, `os: true`, `posix: true`, `strtoll: true`)
2. **Profile-пакет** — `declare platform` в `index.d.tsc` профиля
3. **`builds.*` в `tsc.package.json`** — проектные настройки
4. **CLI флаги** — `--platform`, `--build`, `--optimize`, и т.д.

### Два способа подключить профиль

```bash
# CLI — quick test
tsclang build main.tsc --platform @tsclang/avr-platform
```

```json
// tsc.package.json — проект
{
  "builds": {
    "avr": {
      "profile": "@tsclang/avr-platform",
      "optimize": "Os",
      "outDir": "build/avr"
    }
  }
}
```

```bash
# Выбор named build
tsclang build main.tsc --build avr
```

Оба способа эквивалентны. CLI удобен для quick tests, `builds.*.profile` — для проектов.

### Правило приоритета

```
CLI флаги  >  profile capabilities  >  builds.*  >  desktop default
```

**Capabilities — неизменны.** Если профиль задаёт `allocator: "static"`:
- CLI `--allocator heap` → **ошибка** (конфликт с профилем)
- `builds.avr.allocator: "heap"` → **ошибка** (конфликт с профилем)

CLI может задать только **проектные настройки** (не capabilities): `--optimize`, `--out-dir`, `--emit`, `--default-number` (если не конфликтует с `fpu`).

### Таблица — что где можно задать

| Поле | Profile | `builds.*` | CLI | Переопределяемо? |
|------|---------|-----------|-----|-----------------|
| `allocator` | ✅ (обязательное) | ❌ | ❌ | Нет |
| `async` | ✅ (обязательное) | ❌ | ❌ | Нет |
| `fpu` | ✅ | ❌ | ❌ | Нет |
| `bits` | ✅ | ❌ | ❌ | Нет |
| `usize` | ✅ | ❌ | ❌ | Нет |
| `unaligned_access` | ✅ | ❌ | ❌ | Нет |
| `os` | ✅ | ❌ | ❌ | Нет |
| `posix` | ✅ (обязательное) | ❌ | ❌ | Нет |
| `strtoll` | ✅ (обязательное) | ❌ | ❌ | Нет |
| `console_uart` | ✅ | ❌ | ❌ | Нет |
| `console_baud` | ✅ | ❌ | ❌ | Нет |
| `heap_size` | ✅ | ❌ | ❌ | Нет |
| `stack_size` | ✅ | ❌ | ❌ | Нет |
| `ram_size` | ✅ | ❌ | ❌ | Нет |
| `flash_size` | ✅ | ❌ | ❌ | Нет |
| `toolchain` | ✅ | ❌ | ❌ | Нет |
| `toolchainFile` | ✅ | ❌ | ❌ | Нет |
| `include` | ✅ | ❌ | ❌ | Нет |
| `optimize` | ❌ | ✅ | ✅ | Да |
| `outDir` | ❌ | ✅ | ✅ | Да |
| `emit` | ❌ | ✅ | ✅ | Да |
| `defaultNumber` | ❌ | ✅ | ✅ | Да (если не конфликтует с `fpu`) |
| `binaryMode` | ❌ | ✅ | ✅ | Да |
| `stringBufferSize` | ❌ | ✅ | ✅ | Да |

## Build flow

### Путь пакетов

TSClang использует **flat `tsc_packages/`** (как Cargo/Go), не вложенные `node_modules/`:

```
myapp/
  tsc_packages/
    @tsclang/avr-platform/
      index.d.tsc           ← declare platform { ... }
      include/              ← C-заголовки
      src/                  ← TSC-обёртки (опционально)
      toolchain.cmake
  tsc.package.json
  src/
    main.tsc
```

### Профиль resolution

1. CLI: `--platform @tsclang/avr-platform` → ищет `tsc_packages/@tsclang/avr-platform/index.d.tsc`
2. `tsc.package.json`: `builds.avr.profile: "@tsclang/avr-platform"` → тот же путь
3. Локальный путь: `builds.avr.profile: "./profiles/my-platform.d.tsc"` → относительный путь от проекта

### TSC-обёртки из профиля

Компилируются вместе с основным кодом через обычный `import`:

```typescript
// main.tsc
import { pinMode, digitalWrite } from "@tsclang/avr-platform/hal"
```

Компилятор резолвит `tsc_packages/@tsclang/avr-platform/src/hal.tsc`, компилирует как библиотечный модуль, линкует с основным кодом.

### Pipeline

```
tsclang build main.tsc --platform @tsclang/avr-platform
     ↓
1. Найти профиль → tsc_packages/@tsclang/avr-platform/index.d.tsc
2. Парсить declare platform → { allocator: "static", async: "none", fpu: false, ... }
3. Проверить обязательные поля (allocator, async)
4. Парсить основной файл → AST
5. Codegen(ast, { capabilities }) → C-код
6. Записать .c файл в outDir
7. Если emit: "binary" / "hex":
   - Вызвать toolchain из профиля (avr-gcc)
   - Добавить -I из include
   - Скомпилировать и слинковать
```

### Выходные файлы

```
build/avr/
  main.c              — C-код (от компилятора)
  CMakeLists.txt      — с toolchain из профиля
  main.hex            — если emit: "hex" (после компиляции toolchain'ом)
```

`CMakeLists.txt` генерируется с учётом профиля:

```cmake
cmake_minimum_required(VERSION 3.16)
project(myapp C)
set(CMAKE_C_COMPILER avr-gcc)           # из профиля
add_compile_options(-mmcu=atmega328p)    # из builds.*.mcu
add_compile_options(-Os)                 # из builds.*.optimize
target_include_directories(myapp PRIVATE
  tsc_packages/@tsclang/avr-platform/include  # из профиля
)
```

## `@stack` декоратор + `stack.*` builtin

### Семантика

- `@stack(name, N)` — **built-in декоратор** (как `@static`, `@readonly`). Создаёт статический массив в BSS.
- `stack.push(name, value)` — **compile-time expression** (builtin, не функция). Push в стек.
- `stack.pop<T>(name)` — **compile-time expression**. Pop из стека, возвращает `T`.
- `stack.empty(name)` — **compile-time expression**. Проверка `top == 0`.

### Пример

```typescript
@stack("nodes", 64)
async function traverse(root: Node): Promise<void> {
    stack.push("nodes", root)
    while (!stack.empty("nodes")) {
        const n: Node = stack.pop<Node>("nodes")
        await process(n)
        if (n.left)  stack.push("nodes", n.left)
        if (n.right) stack.push("nodes", n.right)
    }
}
```

### C-вывод

```c
static Node nodes_stack[64];
static uint8_t nodes_stack_top = 0;

void traverse_poll(Traverse_SM* sm) {
    switch (sm->_state) {
        case 0:
            nodes_stack[nodes_stack_top++] = sm->root;
            sm->_state = 1; break;
        case 1:
            if (nodes_stack_top == 0) { sm->_done = true; return; }
            sm->n = nodes_stack[--nodes_stack_top];
            process_poll(&sm->n_state);
            sm->_state = 2; break;
    }
}
```

### Роль в рекурсии

`@stack` — это **исключение** из запрета рекурсии. Если функция annotated `@stack`, компилятор:
1. Превращает рекурсивный вызов в итеративный цикл с push/pop
2. Размер стека известен на compile-time: `N * sizeof(T)`
3. Проверяет что BSS-потребление не превышает `ram_size`

## defaultNumber

`defaultNumber` — обязательное поле профиля платформы. Определяет тип для `number` и числовых литералов без явной аннотации.

Приоритет: `CLI --default-number` > `builds.<name>.defaultNumber` > `profile.defaultNumber` > `DESKTOP_CAPABILITIES` fallback.

### Правила

| `fpu` | `defaultNumber` | Результат |
|-------|----------------|-----------|
| `true` | `f64`, `f32`, или integer | OK |
| `false` | integer (`i8`..`u32`) | OK |
| `false` | `f32` или `f64` | **Compile error**: "fpu: false conflicts with float defaultNumber" |

### Значения в стандартных профилях

| Профиль | `defaultNumber` | Обоснование |
|---------|----------------|-------------|
| desktop, dos, wasm, wasm32 | `f64` | TS compat |
| ps2 | `f32` | Single-precision FPU |
| arm, genesis | `i32` | No FPU, 32-bit |
| avr, avr-heap, avr-coop, nes, spectrum | `i16` | No FPU, 8-bit (`int` = 16-bit) |

## Ошибки компиляции — формат

Все ошибки должны **точно указывать место** и **подсказывать решение**:

```
input.tsc:5:14  TypeError: "number" resolves to "f64" but target has no FPU (fpu: false)
  → Set "defaultNumber" to an integer type (e.g. "i32") in declare platform or build config
  5 | let x: number = 42;
                ^^^^^^
```

```
input.tsc:1:20  TypeError: float type "f32" is not supported (fpu: false)
  1 | function brightness(r: f32, g: f32, b: f32): f32 {
                          ~~
```

```
input.tsc:3:5  TypeError: function `traverse()` is recursive and stack usage cannot be verified
  → Use @stack to convert to bounded iteration, or rewrite iteratively
  3 |     await traverse(left)
         ^^^^^^^^^^^^^^^^^^^^
```

## Закрытые вопросы

### 1. `allocator` — РЕШЕНО

Два режима: `"heap"` | `"static"`.

**Классы НЕ используют malloc**, независимо от `allocator`. `new X()` для обычного класса всегда генерирует stack value (`X x = X_new(args)`). Heap (malloc) используется только для `Array`, `Map`, `Set`, `closures`.

> **Полная спецификация:** см. [07-classes-ownership.md](../07-classes/07-classes-ownership.md) — секция Allocation Strategy.

| `allocator` | `new X()` (class) | `new Array<T>(N)` | `Arc<T>` / `Weak<T>` | Генерирует |
|-------------|-------------------|-------------------|--------------------------|-----------|
| `"heap"` | stack value | malloc | malloc + ARC | `malloc`/`free` для контейнеров |
| `"heap"` + `heap_size` | stack value | malloc (лимит) | malloc + ARC | `malloc`/`free` + compile-time check |
| `"static"` | stack value / `@pool(N)` | BSS static array | **ошибка** | static arrays / BSS pools |

`@pool(N)` работает на обоих allocator — на embedded (BSS) и на desktop (детерминированный пул). N ≤ 64.

`@heap` (future) работает **только** с `allocator: "heap"`. На `allocator: "static"` → compile error.

`Arc<T>` и `Weak<T>` при `allocator: "static"` → compile error. Нет heap → нет ARC → нет shared ownership. На embedded: `@static let` + `Ref<T>`/`Mut<T>`.

### 2. Migration path — РЕШЕНО

За один раз. Хардкод удаляется полностью, capabilities становятся единственным источником.

`meta.json` в тестах обновляется:

```json
{
  "target": "avr",
  "fpu": true,
  "bits": 8,
  "allocator": "heap",
  "async": "none",
  "os": false,
  "stack_size": 256,
  "usize": "u16"
}
```

Все ~90 существующих `meta.json` обновляются с явными capabilities.

### 3. `Arc<T>` / `Weak<T>` без heap — РЕШЕНО

**Compile error.** `Arc<T>` требует ARC (refcount + free). При `allocator: "static"` нет heap → нет `free()` → refcount бессмысленен. String работает без heap потому что immutable + ring buffer, но `Arc<T>` — mutable shared state, ring buffer не подходит.

### 4. Runtime level — РЕШЕНО

Выводится из `async`:
- `"libuv"` → full runtime
- `"state_machine"` → minimal
- `"none"` → bare

Отдельное поле не нужно.

### 5. `usize` — РЕШЕНО

Явное поле `usize: "u16"` в профиле. `address_bits` удалён — использовался только для usize. Явное поле покрывает краевые случаи (8086: 16-бит CPU с 20-битной адресацией).

### 6. `declare platform` — self-contained — РЕШЕНО

`declare platform` содержит и capabilities, и build config (`toolchain`, `toolchainFile`, `include`). Не разделяем. Профиль-пакет — одна сущность, один импорт.

### 7. `toolchain` — capability профиля — РЕШЕНО

`toolchain` не переопределяется в `builds.*`. Хочешь другой toolchain — форкаешь профиль.

### 8. Обязательные поля — РЕШЕНО

С профилем: `allocator` и `async` — **обязательны**. Никаких дефолтов, программист явно выбирает модель. Без профиля (desktop) — встроенный дефолт.

## Текущий хардкод (для замены)

```
codegen.ts:9     EMBEDDED_TARGETS = {avr, arm, stm32}
codegen.ts:10    ALL_EMBEDDED_TARGETS = {avr, arm, stm32, nes, genesis, ps1, spectrum}
program.ts:106   _retroTargets = [nes, genesis, ps1, ps2, dos, spectrum]
program.ts:112   _noFloatTargets = [nes, genesis, ps1, spectrum]
program.ts:119   _noHeapTargets = [nes, genesis, ps1, spectrum]
program.ts:99    _autoDefaultNumber = _isEmbedded() ? 'f32' : 'f64'
resolve.ts:14    usize → uint16_t для nes/spectrum (хардкод)
```

## Этапы реализации

1. ~~Обновить `13-build.md`~~ — DONE (устаревшие поля заменены, примеры обновлены)
2. ~~Обновить все ~90 `meta.json` тестов~~ — DONE (72 мигрировано на `profile`, 20 используют legacy)
3. ~~Обновить компилятор~~ — DONE (capabilities + fallback в codegen.ts, program.ts, resolve.ts)
4. ~~Обновить CLI~~ — DONE (`--platform`, `--build`, `node_modules` → `tsc_packages`)
5. ~~Создать встроенные профили~~ — DONE (`src/profiles/` — 12 JSON-профилей)
6. ~~Добавить тесты на новые ошибки~~ — DONE (fpu:false + float, Arc+static, async:none + async function)
7. ~~Удалить fallback-хардкод~~ — DONE (capabilities всегда передаются, хардкод удалён из codegen.ts, program.ts, resolve.ts)
8. ~~Превратить JSON-профили в profile-пакеты~~ — DONE (`index.d.tsc` для всех 12 профилей; `include/` и `toolchain.cmake` отложены до реализации runtime)
