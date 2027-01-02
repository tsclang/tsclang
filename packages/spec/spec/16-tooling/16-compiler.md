# TSClang — Архитектура компилятора

> Spec status: unverified · #205

## Фазы компиляции

```
Parse → AST → Decorator pass → Typecheck → Codegen (AST → C)
```

*[PLANNED] IR/SSA pipeline:*
```
Parse → AST → Decorator pass → Typecheck → Lower to IR → Ownership Analysis → Codegen
                                                  ↑              ↑
                                             Flatten CFG    Borrow checker / ARC injection
```

## Decorator pass

Выполняется после парсинга, до проверки типов. Подробно описан в [15-decorators.md](../15-decorators/15-decorators.md).

**Алгоритм:**

1. Обойти все классы и функции в порядке объявления
2. Для каждого декорированного узла — вычислить декораторы сверху вниз (фабрики вызываются)
3. Применить полученные функции снизу вверх — каждая получает и возвращает дескриптор
4. Модифицированный дескриптор заменяет оригинальный узел в AST
5. После обхода всех узлов — AST модифицирован, переходим к Typecheck

**Ограничения фазы:**

| Операция | Разрешено |
|----------|-----------|
| Читать `cls.name`, `desc.params`, `desc.returnType` | ✓ |
| Вызывать `desc.before()`, `desc.after()` | ✓ |
| Вызывать `cls.addField()`, `cls.addMethod()` | ✓ |
| Читать `meta` других классов | ✗ — порядок обхода не гарантирован |
| Вызывать рантайм-функции | ✗ — рантайма ещё нет |
| Читать типы полей добавленных другим декоратором | ✗ — если тот ещё не выполнился |

Ошибки decorator pass — compile-time ошибки, останавливают компиляцию до Typecheck.

---

## IR (Intermediate Representation) *[PLANNED]*

IR — SSA-подобное представление между AST и C на основе **basic blocks**. Flattens вложенность, делает порядок выполнения явным.

### Basic Block

Единица IR — basic block: линейная последовательность инструкций с одним terminator в конце. Нет ветвлений внутри блока — только на границах.

```
block entry:
    alloc x, i32, 5
    alloc y, i32, 10
    branch (x > y), then_block, else_block

block then_block:
    call print, [x]
    jump end_block

block else_block:
    call print, [y]
    jump end_block

block end_block:
    phi result, [x from then_block, y from else_block]
    return result
```

### Инструкции

| Операция | Описание |
|----------|----------|
| `alloc x, type, value` | Создать переменную, владелец |
| `borrow x, source, imm\|mut` | Заимствовать (`Ref`/`Mut`) |
| `retain x` | Увеличить refcount (`Arc`) |
| `release x` | Уменьшить refcount |
| `call x, fn, args` | Вызов функции, результат в `x` |
| `assign x, value` | Присвоение |
| `drop x` | Конец жизни переменной |
| `return value` | Возврат (terminator) |
| `branch cond, then_label, else_label` | Условный переход (terminator) |
| `jump label` | Безусловный переход (terminator) |
| `phi x, [v1 from b1, v2 from b2, ...]` | Phi-node — значение зависит от предыдущего блока |
| `await x, resume_label` | Suspend coroutine (terminator для async) |
| `yield value` | Отдать управление планировщику (async) |

**Phi nodes** появляются при слиянии путей управления — например, переменная присваивается в обеих ветках `if/else`. Phi не генерирует C-код напрямую — borrow checker и кодоген читают его чтобы знать откуда пришло значение.

### Пример трансформации

TypeScript:
```typescript
let users = [user1, user2, user3]
const first = users[0]
push(users, user4)
```

IR:
```
block entry:
    alloc users, User[], [user1, user2, user3]
    borrow first, users[0], imm       // first = Ref<User>
    call _, push, [users, user4]      // ← ошибка: users заимствован (first жив)
    drop first
    drop users
    return void
```

### Async lowering в IR

`async` функция компилируется в state machine. `await` становится `suspend + resume`:

```typescript
async function fetchUser(id: i32): Promise<User> {
    const resp = await fetch("/api/" + id)
    return resp.json<User>()
}
```

IR (после async lowering):

```
// State machine struct: { _state: u8, id: i32, resp: Response }

block state_0:         // initial state
    alloc url, string, "/api/" + id
    call resp_future, fetch, [url]
    await resp_future, state_1     // suspend → сохранить id в struct, выйти
    drop url

block state_1:         // resume after await
    assign resp, resp_future.result
    call result, resp.json<User>, []
    return result

block state_cleanup:   // при отмене или ошибке
    drop resp          // if alive
    return error
```

**Почему IR:**

- Явный порядок операций (не как в AST)
- Простые проверки для borrow checker (линейный проход по блокам)
- Phi nodes делают merge явным — borrow checker видит все пути
- Async lowering — чёткое отображение `await` → state transitions
- Почти 1:1 с C — кодоген тривиальный

## Name mangling

Формальная схема описана в [06-name-mangling.md](../06-functions/06-name-mangling.md) (раздел «Name mangling — формальная схема»). Здесь — замечания для реализации компилятора.

**Что реализует компилятор:**
- Проверка PascalCase для пользовательских типов на этапе парсинга (до typechecking)
- Проверка зарезервированных префиксов (`ref_`, `mut_`, `arc_`, `opt_`, `arr_`) — ошибка компилятора
- Вычисление module slug из package name (`tsc.package.json` → поле `name`) + relative file path
- Формирование mangled name для каждой функции/метода при кодогенерации
- Флаг `--short-symbols`: опускает module slug для executable-проектов (не библиотек)

**Деманглинг:** грамматика самодостаточна — внешние метаданные не нужны. Деманглер реализуется как отдельный инструмент (или встраивается в debugger-интеграцию).

## Debug Info

### Механизм: `#line` директивы

TSClang компилирует `.tsc` → `.c`, затем C-компилятор (gcc/clang/avr-gcc) генерирует бинарь с DWARF. Чтобы DWARF ссылался на исходные `.tsc` файлы, компилятор вставляет `#line` директивы в debug-билде:

```c
/* сгенерированный C — debug профиль */
#line 42 "src/main.tsc"
int32_t result = myapp_src_main_foo_i32(x);

#line 43 "src/main.tsc"
myapp_src_main_bar_string(msg);
```

C-компилятор видит `#line` → записывает в DWARF `src/main.tsc:42` вместо `main.c:17`. GDB, LLDB, OpenOCD читают DWARF и показывают `.tsc` строки. Работает на всех таргетах включая avr-gcc — отдельной настройки не требует.

**`#line` эмитируется только в debug профиле.** В release — не эмитируется:

```json
{ "profile": "debug" }    // #line включены
{ "profile": "release" }  // #line отсутствуют, -O2/-O3
```

### Конфигурация путей

`#line` содержит путь к `.tsc` файлу. Debugger должен его найти. Конфигурируется в `tsc.package.json`:

```json
{ "debugSourceRoot": "relative" }        // по умолчанию — относительно project root
{ "debugSourceRoot": "absolute" }        // абсолютный путь — для remote debugging
{ "debugSourceRoot": "/custom/path" }    // явный базовый путь
```

По умолчанию `relative` — пути портабельны при передаче проекта. `absolute` нужен для embedded, где GDB-сервер (OpenOCD) запущен на другой машине.

### Что видит разработчик в debugger

Файл и строка — `.tsc`. Имена переменных и типы — C (DWARF описывает сгенерированный C, не TSClang):

```
(gdb) backtrace
#0  myapp_src_user_loadUsers () at src/user.tsc:15   ← .tsc строка ✅
#1  myapp_src_main_main ()       at src/main.tsc:8

(gdb) info locals
users = 0x20001234                                   ← C pointer
first = {name = {data = 0x20001250, len = 5}, age = 30}  ← C struct layout
```

**Closure** — видна как struct с captures:
```
_Closure_42 = {ctx = {id = 1, name = ...}}
```

**Async state machine** — видна как struct, `_state` показывает текущую точку:
```
_FetchUser_state = {_state = 1, id = 42, resp = ...}
// _state = 1 означает «после первого await»
```

**Mangled names** — функции видны с C-именами (деманглер встроен в `tsclang debug --dap`).

### Embedded (OpenOCD / SWD)

OpenOCD использует GDB-протокол → читает DWARF → `#line` работает без дополнительной настройки. Конфигурация GDB-сервера стандартная, специфики для TSClang нет. Рекомендуется `"debugSourceRoot": "absolute"` для embedded проектов.

### `tsclang debug --dap` — улучшенный debugging

Базовый debugging через `#line` показывает `.tsc` строки, но имена переменных и типы остаются C-шными. `tsclang debug --dap` запускает DAP-сервер (Debug Adapter Protocol), который сидит между IDE и GDB/OpenOCD и улучшает картину:

```
IDE (VS Code / любая DAP-совместимая)
    ↕  DAP protocol
tsclang debug --dap          ← TSClang DAP server
    ↕  GDB MI protocol
GDB / LLDB / OpenOCD
```

DAP-сервер трансформирует ответы до отправки в IDE:

| Без DAP-сервера | С `tsclang debug --dap` |
|-----------------|------------------------|
| `myapp_src_user_User_getName` | `User.getName()` |
| `_Closure_42 = {ctx = ...}` | `[ctx](x) => ... = {ctx = ...}` |
| `_FetchUser_state._state = 1` | `fetchUser — после первого await` |
| C struct layout | TSClang типы с оригинальными именами полей |

Запуск:
```bash
tsclang debug --dap --port 4711         # desktop: GDB под капотом
tsclang debug --dap --openocd --port 4711   # embedded: OpenOCD под капотом
```

VS Code подключается к порту 4711 через стандартный DAP. Отдельного расширения не нужно — DAP поддерживается встроенно.

### Ограничения

| Что | Статус |
|-----|--------|
| Файл и строка в debugger | ✅ через `#line` |
| TSClang имена с DAP-сервером | ✅ через `tsclang debug --dap` |
| Колонки | ❌ `#line` не поддерживает |
| TSClang типы без DAP-сервера | ❌ видны C-типы |
| Embedded (avr-gcc + OpenOCD) | ✅ работает |

## Методология тестов

Каждый компонент реализуется по одному циклу:

```
1. Тесты    — написать test corpus (формат Этап 0):
               входной .tsc → ожидаемый C output / ошибка компилятора
2. Реализация — реализовать компонент до полного прохождения тестов
3. Лог      — вести log/<компонент>.md: решения, проблемы, изменения дизайна
```

Структура файлов проекта:
```
test/cases/   — test corpus (Этап 0)
log/          — логи компонентов
src/          — исходный код компилятора
```

## Consumer-side monomorphization *[PLANNED]*

Дженерики инстанцируются у потребителя, а не в библиотеке.

**Библиотека компилируется один раз** в IR с «дырами» для типов:

```typescript
// @myco/collections/index.tsc
export function identity<T>(x: T): T {
    return x
}

export class Box<T> {
    constructor(public value: T) {}
}
```

**Кеш библиотеки** содержит IR, не конкретные типы:
```
~/.tsclang/cache/@myco/collections@1.0.0/
  source/
    index.tsc
  build/
    desktop/
      include/
        collections.h      // IR с type holes
      lib/
        libcollections.a   // скомпилированный IR
```

**При компиляции потребителя** — компилятор инстанцирует конкретные варианты:

```typescript
import { identity, Box } from "@myco/collections"

const a = identity(42)           // identity<i32>
const b = identity("hello")      // identity<string>
const box = new Box<User>({...}) // Box<User>
```

**При компиляции проекта:**

1. Загрузить IR библиотеки с type holes
2. Найти использования: `identity<i32>`, `identity<string>`, `Box<User>`
3. Инстанцировать код для каждого типа

Генерируемый C:
```c
// identity<i32>
int32_t  identity_i32(int32_t x)   { return x; }

// identity<string>
String  identity_string(String x) { tsc_string_retain(x); return x; }

// Box<User>
typedef struct { User value; } Box_User;
```

Плюсы:
- Библиотека компилируется один раз (не для каждого набора типов)
- Оптимальная производительность — inlining и специализация под конкретный тип
- В бинарь попадает только используемое

### Формат скомпилированной библиотеки

Скомпилированная TSClang-библиотека в кеше:

```
@myco/mylib@1.0.0/
  source/
    index.tsc
    src/
      utils.tsc
  build/
    desktop/
      include/
        mylib.h
      lib/
        libmylib.a
  metadata.json
```

**`metadata.json`** — описывает публичный API библиотеки для consumer-side monomorphization:

```json
{
  "exports": {
    "foo": { "layout_hash": "abc123" },
    "Bar": { "layout_hash": "def456", "size": 16 }
  },
  "generics": {
    "identity": { "params": ["T"] },
    "Map": { "params": ["K", "V"] }
  }
}
```

- `exports` — конкретные (не generic) экспорты с хешом layout (для инвалидации кеша при изменении структуры)
- `generics` — generic-экспорты с именами параметров — компилятор потребителя инстанцирует их под конкретные типы

## Incremental compilation *(roadmap)*

Без incremental compilation каждый ребилд повторяет все generic инстанциации проекта. Для больших проектов с множеством `Map<K,V>`, `Box<T>` и пользовательских generic-типов это критично для DX.

**Планируется три уровня кеширования:**

**1. Кеш generic инстанциаций**

Результат инстанциации `Map<string, User>` → C-код сохраняется с ключом `(generic_ir_hash, type_args)`. При ребилде — если IR библиотеки и типы не изменились, C-код берётся из кеша без повторной инстанциации.

**2. File-level dependency tracking**

Каждый `.tsc` файл компилируется независимо если его зависимости не изменились. Граф зависимостей строится из `import` деклараций. Изменение `utils.tsc` перекомпилирует только файлы импортирующие `utils.tsc`, не весь проект.

**3. IR caching**

Скомпилированный IR каждого модуля кешируется по хешу исходника. `tsclang build` проверяет хеши и пропускает неизменённые модули.

**Инвалидация кеша** — автоматическая при:
- изменении исходного `.tsc` файла
- изменении версии зависимости (через `layout_hash` в `metadata.json`)
- изменении версии компилятора

Явная очистка: `tsclang build --clean`.

## Optimization levels

TSClang генерирует читаемый C и делегирует машинные оптимизации C-компилятору (gcc/clang/avr-gcc). Дублировать десятилетия работы C-компиляторов нет смысла.

### Что делает tsclang на IR-уровне (независимо от уровня оптимизации)

- **Dead code elimination** — функции, типы и импорты недостижимые из entry point не эмитируются в C. Проверяется статически по графу вызовов.
- **Monomorphization deduplication** — одна generic инстанциация (`Map<string, i32>`) используется в N местах → одна C-функция, не N копий.

Других IR-уровневых оптимизаций tsclang не делает — constant folding, inlining, loop unrolling — всё это задача C-компилятора.

### Что означает `optimize` — флаги C-компилятору

| Уровень | Флаг C-компилятора | Когда использовать |
|---------|-------------------|-------------------|
| `O0` | `-O0` | debug — читаемый C, быстрая компиляция, нет оптимизаций |
| `O1` | `-O1` | базовые оптимизации без увеличения размера бинаря |
| `O2` | `-O2` | стандартный release — скорость без агрессивного увеличения размера |
| `O3` | `-O3` | максимальная скорость — больший бинарь, возможен loop unroll/vectorize |
| `Os` | `-Os` | минимальный размер — для embedded с ограниченным flash |

Дефолт: `O0` в debug профиле, `O2` в release. Для AVR рекомендуется `Os`.

```json
// tsc.package.json
{
  "profiles": {
    "debug":   { "optimize": "O0" },
    "release": { "optimize": "O2" },
    "avr":     { "optimize": "Os" }
  }
}
```

Уровень оптимизации не влияет на корректность генерируемого C — только на флаги переданные C-компилятору.

## Error messages

### Формат

```
error[TSC-EXXX]: <краткое описание>
  --> <file>:<line>:<col>
   |
<line-1> | <исходный код>
         | ^^^ <метка что именно не так>
<line-2> | <исходный код>
         | --- <метка связанного места>
   |
   = hint: <что сделать>
   = note: <дополнительный контекст> (опционально)
```

- **Код ошибки** `TSC-EXXX` — стабильный идентификатор, не меняется между версиями компилятора. Можно искать в документации.
- **Сниппет** — показывает несколько строк вокруг ошибки с `^^^` под проблемным местом и `---` под связанными местами.
- **hint** — конкретное действие: что изменить. Всегда присутствует для ошибок borrow checker и ownership.
- **note** — дополнительный контекст когда причина неочевидна (опционально).

Предупреждения используют тот же формат с `warning[TSC-WXXX]`.

---

### Категории ошибок

#### Borrow checker

```
error[TSC-E042]: cannot borrow `buf` as mutable — already borrowed as immutable
  --> src/parser.tsc:12:5
   |
 9 |     let r: Ref<Buffer> = buf
   |                          --- immutable borrow starts here
12 |     buf.append(data)
   |     ^^^ mutable borrow attempted here
13 |     console.log(r)
   |                 - immutable borrow still used here
   |
   = hint: move last use of `r` before line 12, or restructure to avoid overlapping borrows
```

```
error[TSC-E043]: use of moved value `user`
  --> src/main.tsc:8:20
   |
 5 |     let user = new User("Alice")
 6 |     register(user)
   |              ---- value moved here
 8 |     console.log(user.name)
   |                 ^^^^ value used after move
   |
   = hint: clone before moving: `register(user.clone())`, or pass as `Ref<User>` if ownership not needed
```

```
error[TSC-E044]: `Ref<T>` cannot be stored in a field — lifetime cannot be tracked
  --> src/parser.tsc:3:5
   |
 3 |     data: Ref<Buffer>
   |     ^^^^^^^^^^^^^^^^^ field cannot hold a borrow
   |
   = hint: pass `Ref<Buffer>` as a method parameter instead (see ownership patterns)
   = note: borrows in fields require lifetime annotations which TSClang does not support
```

#### Ownership / await

```
error[TSC-E051]: borrow does not live long enough — `Ref<T>` cannot cross `await`
  --> src/handler.tsc:9:5
   |
 7 |     let r: Ref<User> = getUser()
 8 |     await fetchData()
   |     ^^^^^ borrow cannot cross await point
 9 |     console.log(r.name)
   |
   = hint: clone the value before await: `let name = r.name` or `let u = r.clone()`
```

#### Типы

```
error[TSC-E011]: type mismatch — expected `i32`, got `f64`
  --> src/calc.tsc:5:18
   |
 5 |     let x: i32 = 3.14
   |                  ^^^^ expected i32
   |
   = hint: use explicit cast `3.14 as i32` (truncates) or change type to `f64`
```

```
error[TSC-E021]: property `nmae` does not exist on type `User`
  --> src/main.tsc:7:15
   |
 7 |     console.log(user.nmae)
   |                      ^^^^ unknown property
   |
   = hint: did you mean `name`?
```

#### Embedded / платформа

```
error[TSC-E071]: `Arc<T>` is not available on heap:false platforms
  --> src/sensor.tsc:4:18
   |
 4 |     let shared = new Arc(sensor)
   |                  ^^^^^^^^^^^^^^^ requires heap allocation
   |
   = hint: use owned value or pass as `Ref<T>` parameter
   = note: current platform profile has `heap: false`
```

```
warning[TSC-W011]: i64 on 8-bit target is expensive (8 bytes, up to 8 instructions per operation)
  --> src/main.tsc:3:5
   |
 3 |     let counter: i64 = 0
   |                  ^^^ expensive type on AVR
   |
   = hint: use i32 if range allows (max i32: 2_147_483_647)
```

#### Exhaustiveness

```
error[TSC-E031]: non-exhaustive switch — missing case `Direction.Up`
  --> src/move.tsc:6:5
   |
 6 |     switch (dir) {
   |     ^^^^^^^^^^^^^ not all variants covered
   |
   = hint: add `case Direction.Up: ...` or `default: assertNever(dir)`
```

---

#### Семантические проверки (до codegen)

Отдельный pass (`semantics.ts`) запускается после парсинга, но до codegen и до кеша — артефакт в кеше всегда семантически валиден. Pass проверяет два пространства имён: **type space** (классы, интерфейсы, enum, type alias, импорты типов — файловый, позиции нечувствительны, типы хойстятся) и **value space** (переменные, функции, параметры — цепочка скоупов с TDZ-проверкой по позиции).

```
error[E121]: unknown type name 'User'
  --> src/main.tsc:3:16
```

```
error[E122]: undeclared identifier 'usr'
  --> src/main.tsc:7:18
```

```
error[E123]: 'x' is already declared in this scope
  --> src/main.tsc:4:9
```

```
error[E124]: cannot initialize flag: boolean with a number literal
  --> src/main.tsc:2:22
```

**E121 — unknown type name.** Имя в type-аннотации не является builtin-типом, обёрткой (Arc/Ref/Mut/Array/Map/…), type-параметром, типом этого файла или импортом. Utility-типы TS (Record, Pick, Omit, Awaited, ReturnType, …) — builtin.

**E122 — undeclared identifier.** Имя в value-позиции не объявлено ни в одном видимом скоупе (переменная, параметр, функция, класс, enum, импорт, language builtin); идентификаторы внутри template-интерполяций проверяются так же (#470). Использование `let`/`const` до строки объявления (TDZ) — та же E122. Хойстятся pre-scan'ом и видны до строки объявления: `function` (включая overload-наборы), `class`, `enum`, `declare const`/`declare function`, импорты и `var` (#471: скалярный `var` pre-decl'ится zero-init, объявления демотируются в присваивания; чтение до объявления видит `0`, TDZ на `var` не действует) — см. [06-functions.md](../06-functions/06-functions.md#hoisting-и-порядок-объявлений). Если hoisting требуется, но не поддержан (не-скаляр, for-of/for-in-биндинг вне цикла, захват замыканием) — `error[E430]` вместо E122. Top-level `var`-циклы — единый static-global биндинг ([06-closures.md](../06-functions/06-closures.md)). Внутри вложенной функции обращение к переменной, объявленной позже в внешем скоупе, разрешено (отложенное исполнение). Задокументированные дивергенции раннего чтения промотируемых глобалей (const-init виден значением, non-const-init — zero-init) — там же.

**E123 — duplicate declaration.** Два биндинга с одним именем в одном скоупе. Как в TypeScript, легальны: набор overload-сигнатур (bodyless `function` + одна реализация) и interface/interface, interface/class merging. Всё остальное — ошибка. Первое объявление выигрывает — каскада нет.

**E124 — literal/annotation mismatch.** Литерал в инициализаторе не подходит примитивному типу: number → boolean/string; boolean/string → number-тип; float-текст → char; вне диапазона 0–255 → char. Граница ответственности:

| Ситуация | Код |
|----------|-----|
| Не тот **вид** литерала (number в boolean и т.п.) | **E124** (этот pass) |
| Float-текст в `i32` и других целых (например `2.0`) | **E124** |
| Дробное значение в целочисленный тип (`3.14`) | E100 (codegen, существующий) |
| Целочисленный диапазон (`300` в `i8`) | E101 (codegen) |
| Многосимвольная/пустая строка в `char` | E102 (codegen) |

Под `any`/`unknown` проверка пропускается; `null`-инициализация не проверяется (её правила — в §Переменные).

**E125 — mixed-type equality (codegen).** Родственная проверка типов, но выполняется в codegen (`operators.ts`, рядом с E100/E105), потому что требует type inference выражений. Операнды `==`/`!=`/`===`/`!==` из разных скалярных категорий (число — включая enum и char, boolean, строка): `===`/`!==` — всегда ошибка (коерсия расходилась бы с TS/JS, где смешанный `===` даёт TS2367/`false`); `==`/`!=` коерсируются неявно по ECMAScript Abstract Equality с предупреждением W012, но strict-правило `no-mixed-eq` делает и их ошибкой. Decimal-типы (d8–d64) не коерсируются никогда. Явное приведение — рекомендуемый путь (#237).

```
error[E125]: cannot compare f64 and string: '===' has no type coercion
  = help: convert both sides to the same type first (e.g. n.toString() == s)
  = help: '===' never coerces mixed types — use '==' for JS Abstract Equality coercion
```

**E126 — equality on non-scalar operands (codegen).** Equality с операндами, для которых нет сравнения значений: скаляр против `Array`/экземпляра класса, массивы разных типов элементов, вложенные массивы (`Array<Array<…>>`), массивы ссылок на классы. Сравнение массивов примитивов/string работает (по содержимому, `tsc_array_eq_*`); `class == class` одного типа — идентичность, как в TS (#284, array-половина).

```
error[E126]: cannot compare i32 and i32[] with '==': no value equality for these types
  = help: a scalar can never equal an array or an object instance
```

**E127 — comparison with null on non-nullable type (codegen).** Null-литерал в `==`/`!=`/`===`/`!==` с операндом value-типа (числа, `boolean`, `string`, enum, `Array`, `Map`, `Set`, plain-класс — они struct'ы/числа и не бывают null). Сравнение константно (`false` для `==`/`===`, `true` для `!=`/`!==`) и раньше эмитило невалидный C (`tsc_string_eq(s, NULL)`, `Point != NULL` для struct'а). Указатели (`Arc`/`Weak`/nullable → `T *`), optional-типы (ранний null-check) и `unknown` (runtime-бокс) — легальны (#284).

```
error[E127]: cannot compare string and null with '==': string can never be null — the result is always false
  = help: if null is possible, declare the type optional: T | null
  = help: drop the check — this value is never null
```

### Правила оформления hint

- **Конкретно:** `use r.clone()`, не «исправьте ошибку заимствования»
- **Один вариант:** если решений несколько — показать наиболее вероятное, остальные в `note`
- **Без жаргона:** не «lifetime constraint violated», а «borrow still used here»
- **Указывать строку** когда fix в другом месте: `= hint: move line 13 before line 9`

### Каталог warnings (W001-W017)

| Код | Триггер | Файл |
|-----|---------|------|
| W001 | class/Array/Map/Set в boolean context — всегда truthy | `dispatch.ts` |
| W002 | `!expr` где expr всегда truthy — dead code | `dispatch.ts` |
| W003 | switch по enum без покрытия всех вариантов (без default) | `control-flow.ts` |
| W004 | `native` блок — C код вставлен как есть, без проверок | `control-flow.ts` |
| W005 | `unsafe` блок — ownership и type checks отключены | `control-flow.ts` |
| W006 | Прямая рекурсия в async функции — heap allocation required | `async-emit.ts` |
| W007 | `@struct` с неэффективным порядком полей (padding ≥4 bytes, >20%) | `class.ts` |
| W008 | Move из `const` binding в strict mode (без strict → E003); НЕ применяется к move-out на выходах из фрейма — `return`/`throw` легальны в любом режиме (#437, #454) | `assign.ts`, `vardecl.ts`, `call-dispatch.ts` |
| W009 | `mut` метод на классе где ВСЕ поля readonly | `decorators.ts` |
| W010 | `AsyncMutex.lock()` в async функции (блокирующий вызов) | `concurrency.ts` |
| W011 | `i64`/`u64`/`f64`/`f32` на 8-bit платформе (дорого) | `vardecl.ts` |
| W012 | смешанный `==`/`!=` скалярных категорий — неявная коерсия по JS Abstract Equality | `operators.ts` |
| W014 | чтение `.value`/`.error` Result без единого `.ok` в функции — [09-errors.md](../09-errors/09-errors.md) | `codegen.ts`, `func.ts` |
| W015 | unknown decorator — имя не встроенное и не объявленное, игнорируется; strict `no-unknown-decorator` → E420 | `program.ts` |
| W016 | чтение payload-поля discriminated union без чтения tag-поля в той же функции — [09-errors.md](../09-errors/09-errors.md) | `diagnostics.ts` |
| W017 | динамическая String в long-lived storage при `allocator: "static"` (глобал/поле/элемент массива/Map) — ring pool затирает; strict `no-transient-string` → E421 — [03-strings-ownership.md](../03-types/03-strings-ownership.md) | `codegen.ts` |

**W013 — retired (#295, стадия v2c).** Предупреждение «snapshot capture diverges from TS» (#294) удалено: arrow-замыкания с implicit capture теперь делят ячейку с enclosing-блоком (shared cell, см. [06-closures.md](../06-functions/06-closures.md) D2) — наблюдаемое расхождение, которое W013 охранял, в этих позициях исчезло. Оставшиеся snapshot-позиции (верхний уровень программы, захват из внешних блоков, захват внутри тела замыкания) — документированные границы спеки, не диагностируемые. Код W013 зарезервирован (не переиспользуется); API `warnings` в `compile.ts` сохранено для будущих диагностикум. Тесты `warn-*` удалены из корпуса; `collectReactiveArrows` (`func-ref-vars.ts`) сохранён — его использует reactive-codegen.

## Test Engine API (для генерации тестов и тестирования компилятора)

Jest-like API для написания тестов на TypeScript. Каждый тест прогоняет TSClang > C > binary и проверяет stdout.

### Базовый API

```typescript
import { describe, test, run, compile, expect, file } from "@tsclang/test-engine"

describe("math", () => {
  test("sum works", () => {
    const output = run(`console.log(sum(1, 2))`)
    expect(output).toBe("3")
  })

  test("throws on type error", () => {
    expect(() => run(`let x: i32 = "hello"`)).toThrow(TscCompilationError)
  })

  test("compiles to C", () => {
    const c = compile(`let x: i32 = 42`)
    expect(c).toContain("int32_t")
    expect(c).not.toContain("malloc")
  })
})
```

### Функции

| Функция | Описание |
|---------|----------|
| `describe(name, fn)` | группировка тестов |
| `test(name, callback)` | регистрация теста (регистрация ≠ выполнение) |
| `test(name, fn, { xfail: '#NNN' })` | known-bug: падение = xfailed, починка = XPASS (видно, не краснит) |
| `test.only / test.skip` | селективный запуск; фильтр — CLI-раннер `-t <подстрока>…` (один флаг, значения через пробел, OR; путь — до `-t`) или env `TSC_TEST_FILTER`. В дереве CLI-раннера `.only` — ошибка запуска (exit 1, summary не печатается): селективность принадлежит фильтрам, а не правкам исходника; программный `runSuite()` сохраняет `.only` для локальной отладки |
| `run(codeOrPath, opts?)` | конвейер TSC > C > binary, возвращает stdout (CRLF нормализован); путь `.tsc` — относительно файла-вызывающего (или `opts.rootDir`) |
| `build(codeOrPath, opts?)` | конвейер TSC > C > C-компиляция **без запуска** бинарника — «собирается родным тулчейном таргета»; кидает на провале любой фазы |
| `compile(codeOrPath, opts?)` | конвейер TSC > C, возвращает C-код; те же опции таргета и **тот же контракт ошибок**, что у `run()`/`build()` — фазу tsc все три входа проходят одним код-путём |
| `file(path)` | читает .tsc-файл (путь — относительно файла-вызывающего) |
| `expect(value)` | матчер-chain для значений |
| `expect(() => ...)` | матчер-chain для проверки throw |
| `runSuite(register, opts?)` | программный прогон изолированного сьюта (самотесты движка, воркеры #207). Исполнение тестов тест-файлом — работа CLI-раннера `pnpm test:engine` (единственная дверь запуска); пользовательского `printSummary()` нет |
| `sets / settings / contract` | декларативная settings-матрица: зоны имён/настроек/контракта, канонические ID точек; `settings()` требует явный `defaultNumber` (неявный i32 молча подменял бы профиль платформы: desktop → f64, avr → i16); эталон контракта — трёх видов: `{ kind: "run", stdout }`, `{ kind: "compile" }` (сборка тулчейном таргета без запуска, через `build()`), `{ kind: "error", fragment }`. Словари осей — субпуть `@tsclang/test-engine/matrix` |
| `TscCompilationError / CompileError / RuntimeError` | классы ошибок по фазам конвейера. `TscCompilationError` — **только реальные диагностики компилятора** (`isTscErrorBag`: parse/semantics/codegen), сообщение форматируется как `[E075] message; …` (parse-ошибки без E-кода — просто текст). Внутренний крах пайплайна, ошибки ФС (нет файла — `ENOENT`) и прочие не-диагностики **пробрасываются как есть**: обёрнутый краш удовлетворял бы эталон `{ kind: "error" }` и превращал баг движка/компилятора в тихое зелёное. Контракт един для `run()` / `build()` / `compile()` |

### Matchers

- `toBe(expected)`, `toBeGreaterThan(n)`, `toBeLessThan(n)`
- `toContain(substring)`, `toMatch(regex)`
- `toBeTruthy()`, `toBeFalsy()`, `toBeNull()`, `toBeCloseTo(n, precision?)`, `toBeNaN()`
- `toMatchC(expectedC?)` — сравнение C-кода, обе стороны прогоняются через `normalizeC()`; без аргумента — файл-снапшот-режим: ключ = полное имя теста, файл `__c-snapshots__/<тест-файл>.jsonl` рядом с тестом; отсутствующая запись создаётся, перезапись — `TSC_SNAPSHOT_UPDATE=1`. Под `CI=true` отсутствующий снапшот — провал, а не создание (чистый чекаут не должен «проходить» на пустом сторе); явная перезапись `TSC_SNAPSHOT_UPDATE=1` работает и под CI. Вторичный режим — для кодген-деталей, невидимых поведению (манглинг, layout, порядок cleanup)
- `.not.`-инверсия у всех value-матчеров (для файл-снапшотов не определена)

### Опции run()

- `compiler` — **сознательный пин** бэкенда: `gcc`, `clang`, `msvc`, `avr-gcc`, `wasm` (например, сравнение gcc против clang на desktop). Без пина бэкенд выбирается по таргету — `backendForTarget(target)`: desktop → дефолтный компилятор, avr → avr-gcc, wasm32 → wasm; таргет без зарегистрированного бэкенда или недоступный тулчейн — громкий `CompileError`, никогда тихий фолбэк на desktop. Доступность бэкенда пробуется один раз на имя за процесс (`backendAvailable`; probe, бросающий исключение, тоже считается «недоступен»)
- `target`, `defaultNumber`, `strict`, `timeoutMs`
- capability-оверрайды поверх профиля: `fpu`, `bits`, `allocator`, `async`, `usize`, `os`, `posix`, `strtoll`
- `mcu` / `freq` — AVR: модель МК (`-mmcu=`, например `"atmega2560"`) и частота simavr в Гц; пробрасываются и в компиляцию, и в запуск

Профиль таргета задаёт не только codegen, но и C-дефайны компиляции: `run()` передаёт бэкенду `capabilityDefines(профиля)` — ровно то же, что делает CLI `tsclang build` (avr получает `TSC_NO_POSIX`, `TSC_NO_STRTOLL`, `TSC_CONSOLE_UART`, `TSC_CONSOLE_BAUD=9600` и т.п. из своего профиля). Поэтому AVR-тесту достаточно `target: "avr"`: профиль даёт codegen-опции, C-дефайны и выбор бэкенда (avr-gcc + simavr) — один и тот же лукап `backendForTarget` обслуживает и гейт доступности декларативных контрактов, и само исполнение. Пин `compiler` — только для сознательной подмены бэкенда, а не обязательный спутник нестандартного таргета.

### Бэкенды

- `gcc` (на Windows — через MSYS2), `clang`, `msvc` (Windows), `avr-gcc` (AVR + simavr), `wasm` (emcc + node). wasm-бэкенд всегда добавляет `-DTSC_WASM -sWASM=1 -sSTANDALONE_WASM=1` — паритет с CLI `--emit wasm`: runtime.h активирует WASM-ветки тем же дефайном, что и в проде. avr-gcc добавляет только тулчейн-константы CLI (`-mmcu=`, `-Os`, `-DTSC_EMBEDDED`); semantic-дефайны приходят из профиля (см. выше).
- Все spawn'ы бэкендов имеют wall-clock таймаут (компиляция — `DEFAULT_COMPILE_TIMEOUT_MS` = 30 с, запуск — `timeoutMs`, по умолчанию 5 с): зависший инструмент — это провал, а не повисший прогон.
- simavr: байты UART приходят на stderr, завёрнутые в ANSI-цвет и с хвостовыми точками (декорация самого simavr, проверена на чистом firmware), баннеры загрузки — на stdout; бэкенд мержит оба потока и вычищает декорации (`normalizeSimavrOut`). Завершение по timeout-kill — норма: exit-код симулятора не является вердиктом прошивки, решение принимает сравнение stdout.
- Ответственность за `success` лежит на бэкенде: движок кидает `RuntimeError` только когда бэкенд сообщил `success: false` (симулятор с захваченным выводом может честно сообщить успех при не-нулевом exit).

### Матрица платформ

`platformMatrix.targetBackends` — честная модель «профиль → доступный бэкенд» для всех 12 профилей компилятора (`packages/compiler/src/profiles/*`): `backend: null` = реальное железо недоступно (нет симулятора/бэкенда — NES, Genesis, PS2, Spectrum, DOS, ARM), такой профиль тестируется только C-фрагментами на desktop-компиляторе. `platformMatrix.targets` — runnable-подмножество, вычисляется из модели (единственный источник истины).

### 4-фазный конвейер

```
TSC > C > [C-check] > binary > run
  1    1.5       2        3
```

`run()` останавливается на 3 фазах. `build()` останавливается после фазы 2 (C-компиляция, без запуска). `compile()` останавливается после фазы 1. Фаза 1 у всех трёх входов — один код-путь (`compileToC`): диагностика из TSC-фазы всегда приходит одинаковым классом и форматом, какой бы вход ни вызвал компиляцию.