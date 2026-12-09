# TSClang — Спецификация и фазы реализации

## Разделы

Спецификация языка организована по логическим слоям.

Каждый файл раздела несёт строку статуса верификации (`> Spec status: verified @ <commit> / unverified`) — сверка спеки с кодом идёт последовательно, журнал решений: [#205](https://github.com/tsclang/tsclang/issues/205).

| Раздел | Содержимое |
|--------|-----------|
| [01-intro](./01-intro/) | Зачем, дизайн-философия, overview, установка |
| [02-syntax](./02-syntax/) | Синтаксис: форматирование, переменные, операторы, truthy/falsy |
| [03-types](./03-types/) | Типы: числа, строки, null, enum, Date, Type Aliases, конвертация, special types |
| [04-ownership](./04-ownership/) | Ownership, borrow checker, Clone, Arc/Weak, const vs let |
| [05-control-flow](./05-control-flow/) | Управляющие конструкции: match, switch, for-of, while |
| [06-functions](./06-functions/) | Функции: перегрузка, name mangling, closures, extension methods, extern "C", default params |
| [07-classes](./07-classes/) | Классы: generics, интерфейсы, instanceof, this, packed/align |
| [08-collections](./08-collections/) | Массивы, tuples, slices, spread/destructuring |
| [09-errors](./09-errors/) | Обработка ошибок: throws, try/catch, cleanup |
| [10-async](./10-async/) | Async/await: state machines, Promise, AbortSignal, AsyncMutex, async generators, @static generators, @stack |
| [11-concurrency](./11-concurrency/) | Threads, Atomic, channel, ISR, Volatile, std/sync, embedded annotations |
| [12-modules](./12-modules/) | Модульная система, C interop, .d.tsc, @platform, import/export |
| [13-build](./13-build/) | Система сборки, CLI, tsc.package.json, package manager, embedded inline/pool |
| [14-stdlib](./14-stdlib/) | Стандартная библиотека (IO, FS, Net, WS, HAL, AVR, Reactive, Regex) |
| [15-decorators](./15-decorators/) | Декораторы: синтаксис, Descriptor API, codegen |
| [16-tooling](./16-tooling/) | Компилятор, IR, LSP, Linter, Оптимизатор |
| [17-migration](./17-migration/) | Migration guide: TypeScript → TSClang |

Тесты организованы по разделам спецификации (см. ниже «Структура тестов»).

---

## Оглавление

### 01 — Введение ([01-intro/](./01-intro/))

| Раздел | О чём |
|--------|-------|
| **Зачем** | Мотивация: TS-разработчики упираются в C, нужен язык с TS-синтаксисом, C-бэкендом и моделью безопасности Rust. |
| **Для чего** | Целевые области по приоритету: сервер → десктоп → системный уровень → embedded → игры → ретро. |
| **Дизайн-философия** | Иерархия приоритетов (безопасность памяти → производительность → TS-синтаксис) и принцип: TS-разработчик должен чувствовать себя дома. |
| **Overview** | Краткое техническое описание: расширение `.tsc`, CLI `tsclang`, выход `.c/.h + CMakeLists.txt`. |
| **Установка** | Требования (Node, CMake, gcc/clang/avr-gcc) и команды npm-установки CLI. |

### 02 — Синтаксис ([02-syntax/](./02-syntax/))

| Раздел | О чём |
|--------|-------|
| **Форматирование** | Форматирование — никогда не ошибка компилятора; правила пробелов, кавычек, ASI, отступов; `tsclang lint`. |
| **Переменные** | `let` — мутабельная, `const` — иммутабельная; влияет на передачу как `Mut<T>` и вызов `mut`-методов. |
| **Идентификаторы** | Допустимые символы (юникод-буквы, UAX #31 subset); манглинг в ASCII для C (`цена` → `u0446u0435u043du0430`); `$` → `u0024`. |
| **Операторы** | Арифметика, присваивание, сравнения, логика, битовые, прочие; таблица приоритетов. |
| **Truthy / Falsy** | Правила неявного приведения к boolean (отличия от JS). |

### 03 — Система типов ([03-types/](./03-types/))

| Раздел | О чём |
|--------|-------|
| **Типизация** | Структурная (`type`, `interface`) vs номинальная (`class`); объектные литералы; `as`; type inference. |
| **Числовые типы** | Полный набор i8..i64, u8..u64, f32, f64; правила автокаста. |
| **Decimal fixed-point** | `d8`, `d16`, `d32`, `d64` — десятичные типы с фиксированной точкой; scale, literal conversion, FPU-free. |
| **usize** | Платформенный тип размера (`size_t`): 64 бит на desktop, 16 на AVR. |
| **Конвертация типов** | Число↔строка; JS-совместимые глобальные функции (`parseInt`, `parseFloat`). |
| **Строки** | UTF-8 байтовый массив; индексация возвращает `u8`; встроенные методы; `std/string` extensions. |
| **Специальные типы** | `any`, `never`, `void`, `unknown` — семантика и ограничения. |
| **Null** | Nullable типы (`T | null`); optional chaining `?.`; `??` оператор. |
| **Date** | Legacy JS-совместимый API (0-indexed месяцы); для нового кода — `std/temporal`. |
| **Enum** | Числовой, строковый, `const enum`; утилиты; switch/match с enum. |
| **Type Aliases** | `type UserId = i32` (opaque/номинальный) vs `type Point = { ... }` (структурный). |
| **Generic Type Aliases** | `type Nullable<T> = T \| null` — мономорфизация в точке использования (AST→AST подстановка); прозрачные инстансы (`Id<T>`→`uint8_t`), именованные struct/tuple (`Pair<i32,string>`→`Pair_i32_string`), рекурсия через indirection; E120 арность/без аргументов. |
| **String Literal Union** | Compile-time only; компилируется в C enum + rodata таблицу строк; явная конверсия в string; `"a" \| "b" \| null` → `opt_` поверх енума; инлайн-аннотация — error[E109]. |
| **Boolean Literal Union** | `true \| false` коллапс в `bool`; с `null` — `opt_bool`; строгие подмножества и смешение — error[E109]. |
| **Numeric Literal Union** | `type N = 1 \| 2` — typedef носителя (дефолт `number`); явный `type N: u8 = …`; E101 носитель, E114 множество; только именованный алиас; `1 \| 2 \| null` → `opt_` поверх носителя. |
| **Discriminated Unions** | `{ kind: "a"; … } \| { kind: "b"; … }` → tagged struct (bool/string тег, payload-union); сравнение тега с литералом маппится на енум-константу; per-tag `_free`; W016 на unchecked payload; generic `Res<T,E>` → `Res_i32_string`. |
| **Utility Types** | Compile-time type operators: Partial, Required, Readonly, NonNullable, Pick, Omit, Record, ReturnType, Parameters, Awaited; правило А+Б для generic functions. |

### 04 — Ownership и модель памяти ([04-ownership/](./04-ownership/))

| Раздел | О чём |
|--------|-------|
| **Типы владения** | Таблица: `T` (owner), `Ref<T>`, `Mut<T>`, `Arc<T>` (ARC), `Weak<T>`, `Slice<T>` — и их C-представления. |
| **Базовые правила** | Примитивы копируются; сложные типы управляются ownership; `string` — heap-allocated owner. |
| **Owner (T)** | Move при присвоении и передаче в функцию; после move исходная переменная невалидна. |
| **Ref\<T\>** | Immutable borrow; запрещён в полях класса; разрешён в замыканиях; view-паттерн через параметры методов. На самостоятельных примитивах (параметр/локальная/захват) — `E128`. |
| **Mut\<T\>** | Mutable borrow; только один `Mut` одновременно. На самостоятельных примитивах — `E128` (#292). |
| **Arc\<T\>** | ARC (atomic refcount); только desktop/server; строго read-only; не требует interior mutability. |
| **Правила Borrow Checker** | Aliasing XOR mutability; scope-based lifetime без явных аннотаций. |
| **Правила передачи аргументов** | Таблица: что передаётся при разных комбинациях caller/callee ownership. |
| **Interior Mutability** | Почему её нет: event loop однопоточен, actor-паттерн через `Channel`, `Atomic<T>` для счётчиков. |
| **Scope Constraint** | Автоматические lifetime ограничения: borrow не может пережить владельца. |
| **Верхний уровень = module scope** | Глобал — static storage duration, единственный владелец — программа; замыкания читают напрямую (#298); финальный release при выходе из `main`. |
| **Автоматический Drop** | Детерминированное освобождение в обратном порядке объявления; нет GC. |
| **@static let** | Объект в BSS (static lifetime); несколько `Mut<T>` разрешены; при std/threads требует `Atomic<T>`. |
| **Clone** | Явное клонирование owned значений; гейт `implements Clone` / рукописный `clone()`, автогенерация deep-копии `X_clone`, E025 без гейта; `structuredClone` = та же семантика; `.clone()` массив-полей/элементов как обход E007/E009 (#384 A2, A3). |
| **const vs let** | Подробная семантика иммутабельности и ограничения `const`. |

### 05 — Управляющие конструкции ([05-control-flow/](./05-control-flow/))

| Раздел | О чём |
|--------|-------|
| **switch / case** | Ветвление по значению; fallthrough запрещён. |
| **match** | Паттерн-матчинг с exhaustiveness check; fat-pointer matching и discriminated union. |
| **for-of цикл** | Итерация по массивам и строкам; семантика `item` внутри цикла. |
| **while / do-while** | Циклы с условием; `async/await` внутри циклов. |

### 06 — Функции ([06-functions/](./06-functions/))

| Раздел | О чём |
|--------|-------|
| **Функции** | Объявление, стрелочные функции, возвращаемые типы, вывод типа. |
| **Перегрузка функций** | Перегрузка по типам и количеству параметров; C-output через name mangling (`foo_i32`, `foo_string`). |
| **extern "C"** | `extern "C"` функции не могут быть перегружены — манглинг невозможен. |
| **Name mangling** | Полная EBNF-схема кодирования типов в C-имена: кодирование примитивов, пользовательских типов, методов, module slug, коллизии имён. |
| **Дефолтные параметры** | Синтаксис и C-output для параметров по умолчанию. |
| **Extension Methods** | Добавление методов к существующим типам через явный импорт; zero-overhead C-output. |
| **Замыкания** | Правила захвата (примитивы — copy, сложные — `Ref`); явный capture list; C-output — struct. |

### 07 — Классы и объектная система ([07-classes/](./07-classes/))

| Раздел | О чём |
|--------|-------|
| **Generics** | Монорфизация; bounds через `implements`/`extends`; ownership с generic-параметрами. |
| **Интерфейсы** | Структурная типизация; fat pointer (vtable) при наличии методов; `implements`. |
| **instanceof** | Проверка типа через сравнение vtable-адресов O(1); только для interface-переменных. |
| **Классы** | Номинальная типизация; `mut`-методы; `readonly`-поля; наследование только от `Error`. |
| **Семантика `this`** | Правила `self`/`this`; доступ к полям внутри методов; разрешение неоднозначности. |
| **packed / align** | Управление layout: `@packed` (no padding) и `@align(N)` для embedded/FFI. |

### 08 — Коллекции ([08-collections/](./08-collections/))

| Раздел | О чём |
|--------|-------|
| **Массивы и коллекции** | Динамические массивы (capacity/length); `Slice<T>` zero-copy view; `Map<K,V>`; `Set`; `Object`. |
| **Tuples** | Фиксированный кортеж `[A, B, C]`; labeled (dot-access); readonly; optional элементы; rest `...T[]`; C-output — struct. |
| **Индексация и срезы** | Синтаксис `arr[i]`, `arr[a..b]` для массивов и строк. |
| **Spread оператор / Destructuring** | `...arr` для массивов и объектов; правила ownership при spread; деструктуризация с ownership. |
| **Move из массива** | Семантика `arr[i]` как move; borrow через `arr[i]` как `Ref`. |
| **Присваивание в массив-поле** | `o.arr = rhs` (#386): heapify литералов/`new T[n]`, free старого payload, Ident-move (transfer/heap-copy, E002/E003), E009 для `xs[0]`, push на поле. |
| **Мутация коллекции при borrow** | Запрет: активный borrow блокирует мутацию коллекции. |

### 09 — Обработка ошибок ([09-errors/](./09-errors/))

| Раздел | О чём |
|--------|-------|
| **Принцип** | `throws` в сигнатуре; компилируется в Result-struct в C, без `setjmp/longjmp`; zero-cost. |
| **Объявление с throws** | Синтаксис `function f(): T throws E`; компилятор может вывести автоматически. |
| **throw** | Бросается только наследник `Error`; примитивы и произвольные классы — ошибка компилятора. |
| **try / catch / finally** | TS-синтаксис; несколько catch-блоков; union catch; `finally` всегда выполняется. |
| **Union errors** | Функция бросает несколько типов: `throws IOError | NetworkError`. |
| **Оператор `?`** | Propagation ошибки вверх: сокращение для `try { } catch { throw }`. |
| **Оператор `!`** | Unwrap с паникой при ошибке; для случаев "этого не должно произойти". |
| **C-output** | Как Result-struct выглядит в C; tagged union с ok/err полями. |
| **Ownership при ошибках** | Owned переменные освобождаются корректно при throw через `goto cleanup`. |
| **Cleanup при throw** | `goto cleanup` паттерн в C-output: O(N+M) вместо дублирования, все указатели NULL-инициализированы. |
| **Ограничения** | `throw` запрещён в `@interrupt` обработчиках; в `Thread.spawn` — особая семантика. |

### 10 — Async/Await ([10-async/](./10-async/))

| Раздел | О чём |
|--------|-------|
| **Уровни модели** | Четыре механизма: async/await (все платформы), threads (desktop), @isr (embedded), аннотации. |
| **Async runtime** | Event loop → state machines в C → Runtime Interface → libuv / io_uring / poll loop. |
| **State machine size** | Компилятор минимизирует struct: только live переменные через await; статический анализ stack. |
| **Promise\<T\>** | Базовый тип async-значения; `.then/.catch/.finally`; как работает под капотом. |
| **Promise.all / any / race / allSettled** | Комбинаторы: семантика, C-output, типизация ошибок. |
| **Правила await** | Где можно/нельзя использовать `await`; async propagation. |
| **async main** | Entry point с event loop; top-level `await`. |
| **Рекурсивные async** | Ограничения; риски стека на embedded. |
| **AbortSignal** | Отмена задач; `atomic_bool` на desktop vs `bool` на embedded; callbacks через event loop. |
| **AsyncMutex** | Честная FIFO-очередь для координации async-функций на event loop; отличие от `Mutex` (std/sync, только для thread-контекста). |
| **`@static async function*`** | Единственный экземпляр генератора в BSS; `new Gen()` не нужен — генератор живёт в BSS. |
| **`@stack(name, N)`** | Статический стек для async-рекурсии на embedded: N frame slots в BSS + макросы `import { push, pop, empty } from "std/stack"`. |
| **Async generators** | `async function*` + `for await`: потоковая обработка данных; backpressure; C-output как state machine; недоступны на `heap: false`. |
| **Кооперативная многозадачность** | Общий паттерн поверх `@static async function*`; ручной poll loop; `Tasks<N>` как обёртка. |

### 11 — Конкурентность ([11-concurrency/](./11-concurrency/))

| Раздел | О чём |
|--------|-------|
| **Threads (std/threads)** | OS-потоки; блокирующая модель; изолированы от event loop. |
| **Atomic\<T\>** | Атомарные операции; два layout: stack (без escape) и heap (с refcount). |
| **AtomicArray\<T\>** | Массив с атомарным доступом к элементам. |
| **channel\<T\>** | Типизированный канал между потоками; блокирующий send/recv в thread-контексте. |
| **select** | Ожидание нескольких каналов/промисов; type-safe через match; только async-контекст. |
| **Readonly\<T\>** | Send-safe обёртка для передачи данных в потоки; рекурсивная проверка полей. |
| **Thread\<T\>** | Типизированный результат `Thread.spawn`; `await t.join()`. |
| **@isr** | Embedded: обработчики прерываний (`@isr(VECTOR)`); запреты (no alloc, no throw, no await). |
| **Volatile\<T\>** | MMIO регистры; гарантирует отсутствие оптимизации компилятором. |
| **std/sync** | Критические секции на embedded: `interrupts.disable()`. |
| **POSIX-сигналы** | `@signal("SIGTERM")` — обработчики сигналов на desktop *[NOT YET IMPLEMENTED]* (#233). |
| **Итоговая картина** | Сводная схема всей модели конкурентности: async, threads, embedded, связи между ними. |

### 12 — Модульная система ([12-modules/](./12-modules/))

| Раздел | О чём |
|--------|-------|
| **Конвенции** | Соглашения по именованию файлов и модулей. |
| **Export** | Только именованные экспорты; `export default` запрещён; реэкспорт. |
| **Import** | ES-синтаксис; namespace-импорт (`import X from "./m"` = namespace); циклические импорты разрешены. |
| **Порядок инициализации** | Детерминированный порядок init модулей; решение circular deps через forward declarations. |
| **Точка входа** | 5 правил приоритета: конфиг → `main.tsc` → единственный файл → без export → библиотека. |
| **Определение проекта как библиотеки** | Как объявить проект библиотекой; нет entry point. |
| **Генерация C main** | Как TSC генерирует `main()` в C; `async main` запускает event loop. |
| **.d.tsc файлы** | C interop: `declare type`, `declare opaque type`, `declare function`; три вида деклараций. |
| **Scalar** | Тип для variadic C-функций (`printf`); `...args: Scalar[]`. |
| **Path Aliases** | `#` / `~` aliases в `paths` (tsc.package.json); почему не `@`; wildcard; разрешённые символы; приоритет резолюции. |
| **Declaration Merging** | Расширение деклараций без замены; augmentation паттерн. |
| **Inline C (`native`)** | Вставка C-кода напрямую в TSC; когда использовать. |
| **`unsafe {}`** | Отключение проверок TSClang (borrow checker, null checks); эскейп хетч. |
| **@platform** | Декоратор условной компиляции: платформо-зависимые реализации одной функции/класса. |

### 13 — Система сборки ([13-build/](./13-build/))

| Раздел | О чём |
|--------|-------|
| **Типы проектов** | Четыре вида: Executable, TSClang-библиотека, C-wrapper, Platform profile — структуры и tsc.package.json шаблоны. |
| **Build Profiles** | debug / release / embedded; пользовательские профили; флаги оптимизации. |
| **tsc.package.json** | Главный конфиг: поля верхнего уровня, зависимости, targets. |
| **Поля build конфига** | Детальные поля конфигурации сборки. |
| **Platform Profile** | AVR/Cortex/desktop-специфичные настройки: stack_size, MCU, частота. |
| **Полная таблица платформ** | Справочная таблица всех поддерживаемых платформ (Desktop, Mobile, Embedded, Retro, Consoles). |
| **`@struct` class** | Value type без heap и vtable; копируется как C struct; inline-размещение. |
| **`@pool(N)` class** | Статический пул N слотов в BSS; `new Cls()` берёт слот; release через ownership или `drop()`. |
| **declare library** | Требования библиотеки к платформе: поля `declare library`, проверка совместимости при установке. |
| **Pipeline сборки** | Шаги: parse → typecheck → IR → ownership → codegen → cmake → build. |
| **CLI команды** | `build`, `run`, `dev`, `init`, `install`, `update`, `lint` (+ `--format`) — описание и флаги. |
| **tsclang install vs update** | Разница: install фиксирует версии, update обновляет. |
| **Источники зависимостей** | npm-реестр, git, zip-архив, URL — все варианты вместе. |
| **devDependencies** | Зависимости разработки; не попадают в пакет; не устанавливаются с `--production`. |
| **Версионирование** | Semver-строки (`^`, `~`, `>=`). |
| **Резолюция semver-зависимостей** | Алгоритм резолюции конфликтов версий; flat dependency tree. |
| **Flat dependency tree** | Одна версия каждого пакета; конфликты — ошибка компилятора. |
| **Структура lock-файла** | Формат `tsc.package.lock` (JSON); фиксация точных версий для воспроизводимых сборок. |
| **Кеш** | Локальный кеш установленных пакетов; инвалидация. |
| **Реестр** | Пакетный реестр TSClang: v1 — JSON-каталог в GitHub-репо + группа `tsclang platform` (платформы как пакеты). |
| **Strict Mode** | Granular compile-time правила: `no-any`, `no-unsafe`, `no-native`, `safe-math`, `no-lossy-cast`, `no-dynamic-alloc`. Для safety-critical кода (IEC 61508). |

### 14 — Стандартная библиотека ([14-stdlib/](./14-stdlib/))

| Раздел | О чём |
|--------|-------|
| **Принципы** | Общие принципы stdlib: что входит, что выносится в реестр, платформенная доступность. |
| **Error** | Базовый класс `Error { message: string }`; C-output через struct с первым полем. |
| **Globals** | `console`, `setTimeout/setInterval`, `sleep`, `performance.now`, `process.*` — без импорта. |
| **Map\<K,V\>** | Hash map с открытой адресацией; ownership для значений; на embedded — только `new Map<K,V>(N)` с явной ёмкостью (E301 без неё); на `allocator: "static"` операции `tsc_staticmap_<op>_<K>_<V>` генерируются в C-выводе per-specialization, ключи — скаляры или `string` (несравнимые → E418, #363). |
| **Buffer** | Байтовый буфер фиксированного размера; основа для I/O. |
| **DataView** | Типизированный чтение/запись в Buffer: `getU32`, `setI16` и т.д. |
| **process.stdin/stdout/stderr** | Стандартные потоки поверх `Reader`/`Writer` (std/io): desktop/server и профили с `console_uart` (AVR, ARM); retro без UART и wasm — E300 (#327). |
| **Совместимость с платформами** | Таблица: что доступно на desktop vs embedded. |
| **Официальные пакеты в реестре (`@tsclang/*`)** | C-wrappers для популярных C-библиотек: sqlite3, openssl, curl, zlib. |
| **std/io** | Байтовые потоки: `Reader`/`Writer` vtable, `process.std*`, `pipe`/`readAll`/`writeAll`, `readLine` → `opt_String` (null = EOF), sync `read`/`write`; инкрементальные poll поверх блокирующих транспортов (#326–#331). |
| **std/keys** | События клавиатуры: `KeyEvent` (HID-код, layout-независимый), `KeyCode`, `keyboard.setRawMode/events`, `EventReader<KeyEvent>` поверх канала; desktop-транспорт = ANSI-декодер stdin (#330). |
| **std/fs** | Файловая система: read, write, stat, watch. |
| **std/net** | `fetch` (глобальный); HTTP сервер; TCP/UDP сокеты. |
| **std/ws** | WebSocket клиент и сервер. |
| **std/math** | Математические константы (π, e, ...) и функции (sin, cos, sqrt, ...). |
| **std/string** | Unicode extension methods; Regex; кодирование (base64, utf8); форматирование. |
| **std/json** | `JSON.parse` / `JSON.stringify`; типобезопасный разбор через generics. |
| **std/url** | `URL` класс: парсинг, поля (hostname, pathname, searchParams и др.). |
| **std/blob** | Immutable blob байтовых данных; источник для FormData и fetch body. |
| **std/formdata** | `FormData` для multipart/form-data запросов; интеграция с `std/net`. |
| **std/regex** | NFA-движок для регулярных выражений; PCRE через опциональный `@tsc/pcre`. |
| **std/random** | `Random(seed)` (все платформы); `SecureRandom` (desktop); `HardwareRandom` (embedded). |
| **std/temporal** | PlainDate, PlainTime, PlainDateTime, Instant, Duration, ZonedDateTime, Now. |
| **std/threads** | Экспорты: Thread, Atomic, AtomicArray, channel, select, Readonly. |
| **std/hal** | Hardware Abstraction Layer: GPIO, UART, SPI, I2C — платформонезависимые интерфейсы; реализуется в platform profile. |
| **std/reactive** | `Signal<T>`, `effect`, `computed` — реактивный граф зависимостей. |
| **std/libc** | Базовые C bindings (printf, malloc, memcpy и др.); subset определяется platform profile. |
| **std/avr** | AVR-специфичные утилиты: ADC, PWM, sleep, watchdog. |
| **std/nes** | NES-контроллеры: `readJoy1`/`readJoy2` + маски `PAD_*` (nes-only, #329). |
| **std/embedded** | Общие embedded утилиты поверх `std/hal`: `HashMap<K,V>` (struct-of-arrays, djb2+linear probing, String-ключи, функции генерируются в C-выводе per-specialization #364), `StaticMap` (compile-time djb2-bucket switch, только `.get` #363), `Tasks<N>` (кооперативный планировщик), `pointer<T>` (raw-указатель), `Volatile<T>` (MMIO-регистры), `MMIO` через `declare const`. |
| **HAL реализация в platform profile** | Как platform profile предоставляет конкретные реализации интерфейсов `std/hal`. |

### 15 — Декораторы ([15-decorators/](./15-decorators/))

| Раздел | О чём |
|--------|-------|
| **Философия** | Compile-time трансформации AST; не рантайм; ограничения на embedded. |
| **Синтаксис применения** | Места применения: class/method/prop/param/function; с аргументами и без. |
| **Определение декоратора** | `decorator function` синтаксис; перегрузки для разных мест применения; фабрики. |
| **Модель выполнения** | `before()` / `after()` вызовы; захват переменных в замыканиях. |
| **Порядок применения** | Снизу вверх; фабрики вызываются сверху вниз; `@static` всегда последним. |
| **Встроенные comptime-типы** | `TypeRef`, `TypeSet`, `FuncRef`, `FieldRef` — типы для generic-параметров декораторов. |
| **Дескрипторный API** | `ClassDesc` (+ `addField`, `addMethod`), `MethodDesc`, `PropDesc`, `ParamDesc`, `FunctionDesc`, `SelfRef` (`ctx.self.field<T>()`), `MetaStore`. |
| **Comptime-метаданные** | `meta.set<T>()`, `meta.get<T>()` — compile-time аннотации; в C-output не попадают. |
| **Декораторы на async-методах** | State machine wrap; проброс AbortSignal; ограничения на захват `Mut<T>`. |
| **Дженерики и декораторы** | Generic constraints вместо TypeRef; `R extends number` паттерн. |
| **Доступ к параметрам метода** | `ctx.args` — доступ к аргументам; `ctx.result` — к возвращаемому значению в `after()`. |
| **Декоратор и платформа** | Heap-аллокации в декораторах; поле `allocator`; ошибка на `heap: false`. |
| **Экспорт и импорт** | Как экспортировать декоратор из модуля и импортировать в другой. |
| **Паттерны** | Готовые паттерны: мемоизация через `cls.addField`, logging, validation. |
| **Фазы компилятора** | Когда декоратор-пасс выполняется относительно typecheck и ownership analysis. |
| **Модель кодогенерации** | Цепочка wrapper-функций в C; именование; компиляция `ctx.self.field<T>(name)`. |
| **C-вывод** | Примеры итогового C-output: `@log` на методе, `@timing` на async, `@minLength` на свойстве. |

### 16 — Инструментарий ([16-tooling/](./16-tooling/))

| Раздел | О чём |
|--------|-------|
| **Фазы компиляции** | Parse → AST → Decorator pass → Typecheck → Lower to IR → Ownership Analysis → Codegen. |
| **Decorator pass** | Позиция декоратор-пасса в pipeline: после парсинга, до typecheck; алгоритм обхода. |
| **IR** | Линейное IR между AST и C: explicit order, basic blocks, phi nodes; async lowering в IR. |
| **Name mangling** | Compiler-side реализация манглинга: генерация уникальных C-имён, разрешение коллизий между модулями. |
| **Debug Info** | `#line` директивы для сохранения соответствия `.tsc` ↔ `.c`; конфигурация путей; `tsclang debug --dap`; embedded (OpenOCD/SWD). |
| **Методология тестов** | Формат тест-корпуса: входной `.tsc` → ожидаемый C-output или ошибка компилятора. |
| **Consumer-side monomorphization** | Generic-код из зависимостей компилируется в consumer, не в библиотеке; формат скомпилированной библиотеки. |
| **Incremental compilation** | *(roadmap)* Граф зависимостей + IR-кеш; инвалидация по хешу файла. |
| **Optimization levels** | `-O0` / `-O1` / `-Os`; что делает TSClang на IR-уровне vs что передаётся C-компилятору. |
| **Error messages** | Формат `file:line:col: error[EXXX]: message`; категории ошибок; правила оформления hint. |
| **LSP** | Language Server Protocol: hover, completion, definition, diagnostics; JSON-RPC 2.0 на stdin/stdout. |
| **Linter** | AST-правила: `no-unreachable`, `prefer-const`, `no-unused-var`; авто-исправление через `--fix`. |
| **Оптимизатор** | AST-оптимизации: constant folding, dead branch elimination, unused const elimination, borrow elision. |

### 17 — Migration Guide ([17-migration/](./17-migration/))

Руководство по миграции с TypeScript на TSClang: отличия, несовместимости, паттерны адаптации.

---

## Структура тестов

Тесты организованы по разделам спецификации: `test/cases/<NN-section>/<feature>/<name>/`.

Запуск: `pnpm tsx packages/tests/test/runner.ts 03-types` (фильтр по разделу или фиче).

| Раздел | Тестов | Что покрывает |
|--------|--------|---------------|
| `02-syntax` | 161 | Арифметика, присваивание, битовые, сравнения, логика, переменные, formatting, идентификаторы (юникод + манглинг), spread, truthy |
| `03-types` | 601 | Числа, decimal fixed-point, enum, type aliases, tuples, utility types, null/optional, unknown, as-operator, widening, char, usize, Date, DU class-payload free-каскад |
| `04-ownership` | 235 | Ownership, Arc, Weak, Clone (гейт implements/рукописный, выведенный `X_clone` deep copy, вирусная клонируемость, массивы/строки/trivial/DU, E025, `.clone()` как обход E007/E009 — #384 A2), @heap deep clone: указательная форма `static X *X_clone(const X *)` (malloc + категории полей), `.clone()`/`structuredClone` по указателю без `&`, массивы `X *`-элементов — поэлементный `tsc_array_clone_X` (#387), Arc deep clone: `tsc_arc_alloc` + копия payload + сброс refcount/weakcount (новый Arc с refcount = 1), поля Arc/Weak поверхностно, гейт E025 (#387 p2), @static let, destructuring, освобождение class-параметров callee, затирание move-аргумента (let/парам/const+strict), E007/E009 для поля/элемента в move-позиции: arg (this/локал, все 3 диспетча), let из this/параметра, return, обходы Ref/конструктор-копия, только классы с `_free` (#384), массив-поля и элементы-массивы в let/return-позициях — E007/E009 + move+memset у let-владельца, args-массивы легальны (single free, чтение источника после вызова живо), обход `.clone()` (#384 A3), массив-поля как владелец: free-каскад `X_free` (вкл. DU per-tag), heapify литералов/`new T[n]` в поле, присваивание `o.arr = …` (free-old, Ident-move transfer/heap-copy, E002/E003/E009), push на поле, cleanup получателя `let b = o.arr` (#386), параметр-массив в поле (`this.arr = a` / `o.arr = a`) — heapify-копия с retain, источник жив (#388), самоссылочные/ранние/generic массив-поля — forward-typedef + named-struct, mono без конструктора → `{0}` / E415 на аргументы, push-site макросы free/push (#388), каскадный free-макрос самоссылочного массив-поля через `_classFreeStack` (#388), каскадный free-макрос при ПОЗЖЕ объявленном классе-элементе — ensure-first на входе `_ensureArrayFreeMacro` + forward-прототипы взаимных циклов A↔B (#390) |
| `05-control-flow` | 61 | if/else, while, do-while, switch, ternary, for-of, match, labeled break/continue, match-as-expression |
| `06-functions` | 140 | Функции, стрелочные, function expressions, default params, rest params, closures, overloads, extensions, forward-move параметра |
| `07-classes` | 98 | Классы, методы, наследование, instanceof, интерфейсы, field modifiers, move из поля объекта (zero-out/E003/E004), promoted static split-init (runtime-API/ctor/runtime-дефолты/#365, `new @heap` #368), extends-Error borrow-контракт message-аргумента (#371: X_new retain / super borrow-var / steal rvalue), unknown member read/assign = E130 c did-you-mean (#359 п.3), @heap field-ownership: fresh `new` в поле регистрирует дроп у владельца, heap-local move (E002/E003 parity + nullout), drop-on-overwrite, self-assign разегистрация, nested-path null-guard, owner escape подавляет полевые дропы, счётчик `tsc_debug_live_heap` (#359 п.2), nullable-поле юзер-класса → `X*` heap-indirection: NULL-or-owns контракт, drop-on-overwrite, рекурсивный/взаимный free-каскад с forward-prototype, E422/E423 (#359 п.1), move-метод self-контракт (#385: модификатор = единственный маркер, `A self` by value + `A_free(&self)` на выходах, receiver E002/E016/E007/E009 + zero-out, stmt-pos temp+free, E412 `move new`/@heap/iface-слот, `return this` из borrow → `(*self)`/E412) |
| `08-collections` | 283 | Массивы, Map, Set, строки, string methods, objects, slices, element-assign retain-copy классов, push-move zero-out, Array_ move semantics: let-copy/reassign = move + zero-out + перенос cleanup (E002/E003/W008), litHeapify алиасов по цепочке (#360), Array<@heap>-элементы: каноническая пара `Array_X`/`X *`, free-каскад c NULL-guard, push = move (#361), присваивание в массив-поле: heap-or-zeroed инвариант, free-old, Ident-move, E009 (#386) |
| `09-errors` | 156 | throws, try/catch/finally, propagate (?), unwrap (!), bare-throws detection, manual Result handling (.ok/.value/.error), Result-as-value = E415, throws-class contract (coverage catch/caller/throw), nested throw в spawn worker, join() наблюдает ошибку spawn (try/propagate/E415), cleanup (Arc value-slot move #370 + release на ранних выходах happy-блока #372 + throw-borrow retain-copy/union-temp/E415 #375), math try/catch |
| `10-async` | 164 | async/await, Promise, generators, AbortSignal, AsyncMutex, timers, state machines, await в finally, throws-контракты, flush слота при раннем выходе из catch-арма, пользовательский ctor throws-класса, statement-форма Promise.all, Promise<T> throws → Result_T_Err, sync-throws-вызов внутри async (маршрут _res_N + условный divert #374c), new Arc/@heap в async (_cleanup release/free + move-out #374d), union throws ErrA \| ErrB (union-слот try, multi-arm tag-диспетчер, propagate неперехваченных #356 п.3), spawn-capture полей state-frame (retain String + E418 указатели #358), Promise-группы #362: деструктурирование race/any/allSettled (один элемент паттерна), tuple binding Promise.all гомогенных в `Array_T` non-owning view, stored promises (`const p = a()` — ленивый старт на первом await, guards E415 use-as-value/fire-and-forget, items групп), await на member-call → E415 (#382) |
| `11-concurrency` | 52 | Threads, Atomic, AtomicArray, channels, select, ISR, Volatile, Readonly, spawn env retain |
| `12-modules` | 28 | import/export, entry point, declaration merging |
| `13-build` | 209 | CLI, build, strict mode, CMake, platform profile, C interop, @platform, @pool, @struct, declare platform |
| `14-stdlib` | 342 | console, Math, Date, JSON, Buffer, Map, Set, std/* (string, net, ws, fs, hal, reactive, regex, temporal, url, random, embedded), per-specialization static/hash map (#363/#364) |
| `15-decorators` | 25 | decorator function, factories, before/after, order, async methods |
| `16-tooling` | 62 | LSP, linter, formatter, optimizer, sourcemap, wasm, capabilities, retro platforms |
| `book` | 6 | Примеры из документации |

**Всего: 2623 теста** (сумма таблицы выше; CLI-секции считают мультиварианты; +8 skipped; прежние «2576» отстали: #394 фазы 1–3 (прогон (25), 2621) подняли 04-ownership 215→233 и 08-collections 277→283, 10-async 163→164, #390 добавил 2 кейса 04-ownership 233→235). Прогон 2026-12-09 (26): полный корпус — все 16 секций + book ✓ (#390 — каскадный free-макрос массива при ПОЗЖЕ объявленном классе-элементе (`class Box { kids: Item[]; tag: string; }` при `Item` ниже `Box`): макрос запекался raw (только `_tsc_arr_data_free`), без `Item_free`-каскада → строки элементов утекали, порядок объявления менял форму макроса; premise issue устарел после #394 — к моменту запекания элемент УЖЕ зарегистрирован (`ctx.classes.has` = true); реальная дыра: array-field ветка `_ensureClassFree` зовёт `_ensureArrayFreeMacro` напрямую, минуя ensure-first гейты `_ensureArrayStruct`/classFields — `_classFreeFn` элемента ещё null (ленивый) → raw-форма; фикс (types/helpers.ts, единая точка): ensure-first на входе `_ensureArrayFreeMacro` (элемент-класс не на `_classFreeStack` и `_classFreeEmitted` false → `ctx._ensureClassFree(elem)` ДО выбора формы; покрывает все call-сайты — push-макросы, vardecl, closures, async) + `_fwdDeclFreeIfPending` — forward-прототип `static void X_free(X *);` для взаимных циклов `A { bs: B[] }` + `B { as: A[] }` (B_free раскрывает макрос A и зовёт A_free до её определения; ключ `fwdfree_<fn>` в `_emittedHelpers`); self-recursion (элемент = эмитируемый класс) — прототип не нужен, #388-контракт; готч: `_emittedHelpers` кэширует макрос навсегда — ensure-first обязан стоять до первого запекания; +2 кейса 04-ownership/ownership/{later-elem-class-array-cascade [R] gcc — issue-репро, mutual-array-cycle-cascade [R] gcc — A↔B прототипы}; 04:233→235; таблица секций синхронизирована с фактом раннера (04:215→235, 08:277→283, 10:163→164, Всего 2623); спека 08-arrays-ownership.md — контракты порядка; попутно вскрыт #397 (pre-existing, отдельный фикс): @heap-класс-элемент, объявленный позже массива → Array_X typedef value-form `X *data` вместо `X **data` → invalid C). Прогон 2026-12-08 (24): follow-up #385 — move-метод в vtable-слоте интерфейса (`class Impl implements Eater { move consume() }`): vtable кладёт by-value `Impl_consume(Impl self)` в слот `void (*)(void *self)` — несовместимый fn-pointer + реинтерпретация указателя как структуры; теперь E412 на объявлении (emitVtableConstant проверяет matched-метод на `move`); +1 кейс 07-classes/methods/err-move-iface-impl [E]; 07:97→98; спека 07-classes-ownership.md (E412-список) + 07-interfaces.md (примечание vtable = self-указателем). Прогон 2026-12-08 (23): полный корпус — все 16 секций + book ✓ (#385 — контракт move-методов: модификатор `move` — единственный маркер (старая эвристика «метод возвращает класс → move» удалена — меняет ABI: `echo(it: Item): Item` без `move` теперь `Item Item_echo(const Item *self, Item it)`, receiver живёт у caller'а); callee получает `A self` по значению и владеет им — `A_free(&self)` на провале/каждом раннем return/goto-cleanup, `return self;`/`return this;` отдаёт владение (suppression); caller затирает receiver (`a = (A){0};`) с паритетом args: `const` → E003 / strict W008+zero-out, Ref/Mut/Arc → E016, повторное чтение → E002; receiver обязан быть целой owned-локалью — поле/элемент (`o.inner.m()`, `xs[0].m()`) → E007/E009 всегда, без исключения «тривиально копируем»; statement-позиция с owned-возвратом паркует temp + немедленный free (`A _move_call_0 = A_m(a); A_free(&_move_call_0);`) через новый `MethodInfo.retType`; `return this;` из заимствующего метода при by-value классе возвращает точку `(*self)`, но для класса с owned-полями — E412 (поверхностная копия алиасит payload — пометьте метод `move` или верните `.clone()`); E412-ограничения: `move new`, `move` на `@heap`-классе; +7 кейсов 07-classes/methods (move-consume, move-early-return, move-stmt-pos, move-void-consume [R], move-read-after-e002 [E], move-field-receiver-e007 [E], err-move-new [E]); err-move-on-const переписан под новый контракт; 2 expected.c отмигрированы (move-method — Builder_set теперь заимствующий `Builder *self` + `return (*self)`; method-param-forward — echo без move); 07:90→97; спека 07-classes-ownership.md — раздел «Контракт move-методов (#385)» + 07-this.md). Прогон 2026-12-08 (22): 04-ownership 182 ✓, контрольные 03-types 601 ✓, 08-collections 276 ✓, 06-functions 140 ✓ (#384 A3 — закрытие A1-дыр для массивов: (1) `return o.arr` / `let b = this.arr` / `let b = param.arr` — `E007`: массив-поле — всегда owned-handle, исключение «тривиально копируем» к массивам не применимо; `let b = o.arr` при let-владельце — move + `memset(&o.arr, 0, sizeof(Array_Inner))` + `_movedFields` (повторное чтение — `E006`), БЕЗ переноса cleanup на получателя — heap-ность payload поля компилятору неизвестна (утечка, не double free; полноценный fix — issue #386: free-каскад классов не видит Array_-полей, стек-литералы в полях, `o.arr = a` без zero-out); (2) `return arr2[0]` / `let b = arr2[0]` (вложенные массивы `Inner[][]`) — `E009` во всех написаниях (inferred / `T[]` / `Array<T>`): ранние Array_-интерсепторы vardecl возвращались до поздней borrow-цепочки; элементы `Array<Ref<T>>` — легальная копия (`ref_`-указатель — заимствование); (3) аргумент-позиция `take(o.arr)` / `take(arr2[0])` — ОСТАЁТСЯ легальной: callee не освобождает параметры-массивы, single free у владельца — заблокирована позитивами arg-array-field/arg-array-elem; готч реализации: Array_-структуры регистрируются в `_emittedArrayStructs`, НЕ в ctx.classes — гейты `classes.has(resolveType(...))` в vardecl их не видели; добавлены явные Array_-тесты (`_isOwnedArrayCType`) в трёх путях эмита vardecl + guard/mark-хелперы + Index-ветка `_checkMoveOutOfOwner` для вложенных Array_-элементов; обход — `.clone()` (`o.arr.clone()` / `xs[0].clone()` → `tsc_array_clone_<T>`, элементы `implements Clone`); +16 кейсов 04-ownership (10 [E] + 6 [R], включая arg-array-field-read-after — чтение источника после args-передачи живо); 04:167→183; спека 07-classes-ownership.md + 08-arrays-ownership.md + 04-clone.md). Прогон 2026-12-07 (21): полный корпус — все 16 секций + book ✓ (#362 — Promise-группы, 4 шага: (A) деструктурирование `const [data] = await Promise.race/any/allSettled(...)` — паттерн из одного элемента (первый завершившийся/резолвнутый), несколько элементов паттерна → E415 (нужны tuple-типы); (B) tuple binding `const vals = await Promise.all([...])` гомогенных вызовов → `Array_T` non-owning view (`capacity = 0` — free-guard пропускает) поверх backing `<имя>_data[N]` в state-кадре; готч: liveness-фильтр `_scanAsyncBody` выкидывал артефактное backing-поле (нет обращений в исходнике) — исключение `/_data\[\d+\]$/` по прецеденту `_forof_idx_`; гетерогенные/пустые items → E415; (C) stored promises `const p = a()` — вызов лениво стартует в точке первого `await p`, не в точке декларации (реестр `ctx._deferredPromises` per-function с reset'ом, резолв через Ident-ветку `_awaitInfoOf` + `_awaitItemCallNameResolved` в items групп; повторный await перезапускает вызов — ограничение в спеке); guards E415: stored promise use-as-value (dispatch.ts Ident-ветка), bare fire-and-forget async-вызов в ExprStmt (`_asyncFuncs.has(callee)` — покрывает sync и async контексты); (D) await на member-call `await c.m()` → E415 «async methods need state machines» (`_checkAwaitTarget`: Call с Member-callee без awaitInfo; std-роуты fs/sock/net/process/WS не зацеплены) — issue #382 на полноценные async-методы; +12 кейсов 10-async (деструктурирование race/any/allSettled, promise-all/{vardecl-tuple-binding [F], vardecl-tuple-throws [F], stored-items [R] gcc, err-vardecl-hetero [E] E415}, promise/{await-stored [R] gcc, err-use-as-value [E], err-bare-fire-forget [E]}, async/err-await-method [E] E415); 10-async:151→163; спека 10-async.md (формы захвата результата, раздел «Stored promises», правила await) + 10-async-ownership.md). Прогон 2026-12-07 (20): полный корпус — все 16 секций + book ✓ (#361 — `Array<@heap X>` pointer-элементы: интерим-E416 снят, каноническая пара `Array_X` (голое имя класса, без pointer-манглинга `X__`) + C-тип элемента `X *`; две точки нормализации `_arrayElemIdent`/`_arrIdentToCType` (types/helpers.ts) применены в 6 сайтах (resolve TypeArray, new Array, ArrayLit-dispatch, vardecl-аннотация, infer New Array + ArrayLit) — раундтрип идент↔C-тип больше не теряет указательность; `typedef struct { Node **data; … } Array_Node` + макросы по голому имени; free-каскад: per-element NULL-guard + `X_destructor` + `tsc_free`, затем owning `capacity > 0` free — после push-move (`n = NULL`) источник не деструкторится повторно; push = transfer ownership: Ident → E002-пометка, const → E003/W008, let → `n = NULL;` post-stmt, прямой `push(new X(...))` эмитит New-аргумент один раз (elemC = argsC при одиночном не-spread New-элементе); индексация → `X *` → `->`-доступ; попутно (П6) toString-алиасы: `tsc_usize_to_string` и прочие отсутствующие в runtime.h хелперы (usize/u8/u16/u32→u64, i8/i16/char→i32, f32→f64 с кастом) — `arr.length.toString()` нигде в корпусе не был покрыт; +8 кейсов 08-collections/arrays/{heap-elem-new-array, heap-elem-literal, heap-elem-annotated-empty-push, heap-elem-push-move, heap-elem-string-field [R] gcc; err-push-moved-heap-elem [E] E002, err-push-const-heap-elem [E] E003, warn-push-const-heap-elem-strict [W] W008}; удалён устаревший 07-classes/classes/err-array-of-heap-class (E416); 08:268→276, 07:84→83; спека 08-arrays-ownership.md — раздел «Массивы @heap-классов»). Прогон 2026-12-07 (19): полный корпус — все 16 секций + book ✓ (#360 — Array_ move semantics: `let b = a` / `let b: T[] = a` / `b = a` для массивов были поверхностной C-копией хендла — нет E002-пометки источника, нет const-чека (E003/W008), нет затирания, cleanup payload остаётся у источника (выход из scope фрит уже «перемещённые» данные = утечка у назначения), а `push` на копии литерала делал realloc статического буфера (UB); теперь: (1) `tryArrayMoveDecl` в vardecl.ts перехватывает Ident-init на всех трёх Array-декларационных маршрутах (inferred `let b = a`, annotated `let b: T[] = a`, Array_Tuple_; Array_ref_ остаётся копией — borrow-элементы) — borrow-check источника (E002 moved / E003 const / W008 strict-zeroable / E004 ref-param), эмит `Array_T b = a;` + `a = (Array_T){0};` (let всегда, const — только strict W008-путь, как у структур), пометка `_moved` (чтение источника после — E002 через `_checkMoved`); C-const на назначении НЕ ставится — массивы interior-mutable, `const b = a; b.push(4)` легален как в TS; (2) reassign `b = a` — третья ветка move-tracking в assign.ts (зеркало opt_ref_/_isHeap): проверки + пометка + затирание через `_pushPostStmtCleanup` (после строки присваивания, #359 п.2 идиома); (3) `_arrayCleanupTransfer(src, dst, elemIdent)` в codegen.ts — удаляет `tsc_array_free_T(&src)` из любой рамки (blockCleanupStack/loopBodyCleanups/throwsOwnedVars) и регистрирует `&dst` у объявления назначения (через `_registerSymCleanup`), если у назначения ещё нет — single free на выходе; (4) litHeapify-алиасы: pre-scan (nested-fns.ts + program.ts top-level) строит alias-цепочку (`let b = a; let c = b` → корень `a`), `push` по любому алиасу heapify-ит объявление КОРНЯ (memcpy в heap + cleanup), далее move переносит cleanup на алиас — push/realloc безопасен; call-args (`foo(a)`) НЕ тронуты: пометка/E002 уже были, zero-out сознательно не добавлен — callee не освобождает параметры-массивы, единственная точка free остаётся cleanup caller'а (спека 08 выровнена с реализацией: раньше заявляла memset у caller'а); +8 кейсов 08-collections/arrays/{move-let-copy-heap [R] gcc (free &b, не &a), move-read-after-let [E] E002, err-move-const-array [E] E003, warn-move-const-array-strict [W] W008+zero-out, move-reassign-heap [R] gcc (регистрация &a удалена), move-literal-alias-push [R] gcc (heapify корня по алиасу), move-annotated-typeann [R], move-const-dst-push [R] (push на const dst)}; 08:260→268; спека 08-arrays-ownership.md — таблицы vardecl/reassign/call-args переписаны + разделы «Перенос cleanup» и «Литералы и алиасы»). Прогон 2026-12-07 (18): полный корпус — все 16 секций + book ✓ (#359 п.1 — nullable-поле юзер-класса → `X*`: поле `next: Node | null` раньше резолвилось в `opt_Node` (value-член над незавершённым типом = невалидный C, E129 ловил не только циклы но и рекурсию как таковую); теперь строгий классификатор `_nullableUserClassFieldPtr` (TypeUnion, ровно один non-null leaf, голый TypeRef без typeArgs, юзер-класс без @heap/tuple/DU) даёт полю тип `${cname} *` — peek ДО resolveType (side-effect opt_X-эмиссии ломает Phase A), классы видны через pre-scan `_userClassPre` (name-ключи source+cname, до Phase A — взаимная рекурсия A.b/B.a); локали/параметры того же union остаются opt_X; контракт владения: поле NULL или владеет malloc-блоком — `= null` → dropOld+NULL, `= new X()` → malloc+dropOld+assign (аллокатор static → E423), прочий RHS → E422; чтение auto-arrow (`a.next->value`), `!= null` → `!= NULL`; `_ensureClassFree` каскадит `X_free(self->f); tsc_free(self->f);` (self/mutual in-progress → детерминированное имя + forward-prototype от C99+ implicit-decl); DU-классы каскадят nullable-поля per-tag через nullableByTag; mono-generic typedef через fieldCopies с `_fieldTypeCType`; Weak/Ref/Arc-обёртки исключены строгой формой leaf (регрессия weak-field: `Weak<Node> | null` резолвится в `Node *` — shape-тест по суффиксу ошибочно каскадил Node_free); +5 кейсов 07-classes/classes/{nullable-field-recursive [R] gcc 3/live=0, nullable-field-null-assign [F], nullable-field-mutual [F], nullable-field-string-cascade [R] gcc live-strings=0, err-nullable-field-assign-local [E] E422}; err-value-cycle переписан на by-value self-поле (nullable-форма легальна теперь); 07:79→84; спека 07-classes-ownership.md — секция E129 переписана (nullable-поле = pointer-ребро, не value) + новая секция «Nullable-поля пользовательских классов → X*»). Прогон 2026-12-06 (17): полный корпус — все 16 секций + book ✓ (#359 п.2 — владение heap-значением в указательном поле @heap-класса: деструктор не каскадирует по `X*`-полям, присвоенное полю значение раньше не имело дроп-цели (детерминированная утечка, `tsc_debug_live_heap()` > 0); теперь `owner.field… = rhs` переносит дроп на владельца-поля — `_handleHeapFieldAssign` в assign.ts: RHS fresh `new X()` → регистрация field-entry (`a->next`) в кадре владельца (только когда entry владельца во внутреннем кадре — иначе консервативный skip, вложенные блоки/if/loop/условное присваивание не регистрируют = возможная утечка, но не ложный free); RHS heap-локаль → move с parity (E002 moved / E003 const / W008 strict) + nullout `x = NULL;` после строки присваивания; RHS === корень пути (`a.next = a`) → только разрегистрация; пере-присваивание в тот же путь → drop старого значения до assign; присваивание в путь-префикс / owner-reassign / move-эскейп владельца (`return a`, `b = a`) → разрегистрация вложенных entries; эмиссия — обратный порядок кадра (поля до владельца) с null-guard на каждый хоп (`if (a->next != NULL && a->next->next != NULL)`), suppression через `ownerSym._moved`/`entryMoved`; runtime: desktop-счётчик `_tsc_live_heap` + `tsc_debug_live_heap()` (inline-обёртки tsc_malloc/tsc_free, embedded — прежние макросы); попутно 3 pre-existing бага: (a) nullout move-присваивания эмиссился ДО строки присваивания (`a = NULL; b = a;` → b всегда NULL) — теперь через `_pushPostStmtCleanup`; (b) false-E002 на heap decl-move `let b = a` (marking до exprToC триггерил проверку на самом init) — self-contained ранний маршрут в vardecl.ts с const-parity E003/W008; (c) return-UAF: `return a` heap-локали копировал указатель в `_ret_N` и затем освобождал оригинал — `_retIsHeapLocal` в обоих Return-хендлерах (прямой `return a;`, marking до cleanup); +9 кейсов 07-classes/classes/heap-field-* (new-cleanup [R] live=0, new-drop-overwrite [R], local-move [R], alias-overwrite [R] — alias-локаль мувится в поле, move-twice [E] E002, move-const [E] E003, conditional-no-register [F], nested-chain [R], owner-escape [F]); 14-stdlib: desktop-heap-move ожидание E002→E003 (пинировал баг b), desktop-heap-recursive переписан под move-семантику поля (let + чтение через поле, nullout + полевой drop в expected.c); таблица секций синхронизирована с фактом раннера: 04:136→137, 07:70→79, 09:129→156, 13:205→209, 14:337→342; спека 07-classes-ownership.md — раздел «Владение heap-значением в указательном поле»). Прогон 2026-12-06 (16): все 16 секций ✓ (#359 п.3 — unknown class member: доступ к члену (чтение/присваивание) на значении со статически известным классом раньше эмитился молча в невалидный C (a->next → «no member named», #355 п.8 разведка) — теперь error[E130] «class X has no member Y» с did-you-mean-подсказкой (edit distance ≤ 2 по полям); проверка по ctype на всех маршрутах member-эмиссии: dot/arrow-fallback, @heap sym-флаг и X *-ветка, pool opt_ref, closure-env слот, catch-alias (TscError — только message), member-assign; классы вне реестра пропускаются (без ложных срабатываний на builtin); helper _classMemberKnown/_checkClassMember в emit-helpers (walk по superClass-цепочке с cycle guard, TscError/Error → message); попутно errorCode/warnCode в codegen.ts теперь подставляют params в help-строки реестра (раньше только message — {name}/{type} печатались литералом); +6 кейсов 07-classes/classes/err-unknown-member-{assign,read,assert-chain,heap-read,heap-assign,inherited} [E]; 07:64→70; спека 07-classes-ownership.md — раздел E130). Прогон 2026-12-06 (15): полный корпус — все 16 секций + book ✓ (#374(c)(d) — обе раны: (c) sync-вызов throws-функции в теле async-функции не принадлежал ни машине await, ни sync-провалу — три раны: false-E415 «Assigning the result…» при try/catch, «cannot use Result as a value» на использовании VarDecl-позы, и молчаливое `self->a = make_i32(...)` — весь Result-структ в слот значения без проверки `.ok`, catch-арм не эмитился вовсе; теперь интерсептор `_emitAsyncSyncThrowsCall` в `_emitAsyncRegStmt` (до VarDecl/generic-провалов) материализует вызов в `Result_… _res_N` + маршрутизирует ошибку как throw: в try — маркер `__TSC_ASYNC_CALLDIVERT_K_N__`, переписываемый в УСЛОВНЫЙ move в слот try (bind-слот либо `_try_err_K`; класс слота при выводе учитывает класс callee; несовпадение — E415), вне try — autoprop в `self->_result` (E415 non-throws/чужой класс); happy-путь — move `.value` в цель (промоученную/локальную/присваивание/bare с dropped-release); сканер типизирует промоученное поле value-армом (`int32_t a;`, не Result), void — поля нет; union-error callee — E415; +7 кейсов 10-async/async-fn/sync-throws-{vardecl-in-try [R] gcc neg/999, after-await-slot [R] gcc neg, propagate [R] gcc neg, assign-in-try [R] gcc 30, promoted-field [R] gcc 70/70, no-handling [E] E415, class-mismatch [E] E415}; 10:124→134; (d) `new` Arc/@heap-класса в теле async — промоученная VarDecl перехватывается до generic-пути (который эмитил `(Node *){0}` без аллокации + dot-доступ): `tsc_arc_alloc`/heap-temp в поле SM-структуры, полевые дефолты, arrow-доступ (isPointer + `_heapBaseName` в dispatch.ts для self-подстановки), NULL-guarded release/free в `_cleanup` (`arcFields`/`heapFields` late-discovery на SelfCtx), move-out `return n` зануляет поле в ОБОИХ Return-хендлерах; +3 кейса 10-async/async-ownership/{arc-new-promoted [R] gcc 0/7/0, arc-new-return-move [R] gcc arcs0=0/v=5/arcs1=1, heap-new-promoted [R] gcc 7}; спека 10-async-ownership.md — буллет 7.7 + раздел 7.9). Прогон 2026-12-06 (14): полный корпус — все 16 секций + book ✓ (#375 — обе раны: (1) struct-typedef'ы классов эмитились в порядке исходников — value-поле (`err: AppError` / `X | null`), ссылающееся на класс, объявленный НИЖЕ, давало поле над незавершённым типом = невалидный C (E129 ловит только циклы, не «обратный порядок»); теперь блоки определений классов регистрируются как отложенные (`\u0000Name`-плейсхолдеры в typedefs-sink) и `emit()` разрешает их ДО пресканов `_scanPreTop` стабильной топологической сортировкой (Kahn) по value-рёбрам E129-графа; перестановка поблочная (слот j ← блок order[j]), при валидном порядке исходников вывод байт-в-байт прежний; синтез `_new` ctor-less throws-класса и константное поле едут в блоке структуры; (2) `throw a.err` (throw-not-new) — битовая копия ошибки из живого владельца (Arc-поле/поле объекта/элемент массива) шарила `message` с владельцем → double-release после Result_free + owner-cleanup, и ранний выход проскакивал мимо flush extraction-слотов/Arc'ов (утечка); Member/Index-позы теперь retain-копируют в temp `_thrown_N` + флашат живые слоты/Arc'и ДО записи в Result (контракт #372); multi-throw (`throws A | B`) материализует tagged-union temp `{.tag=_Err_X, ._i=v}` (раньше inline-запись struct'а в enum-слот = невалидный C), класс вне throws-списка — E415; Ident-поза не тронута (алиас catch-payload — консервативно, #354); +2 кейса 09-errors/cleanup/{err-class-value-field-order [F], throw-arc-field [R] gcc before/after=0 sbefore/safter=0}; 09:127→129; 2 expected.c регенерированы (throw-arc-field, mx-sync-rethrow-array-elem — Index-borrow теперь retain+slot-free, старый golden утекал слот); спека 09-errors.md/09-cleanup.md/07-classes-ownership.md). Прогон 2026-12-06 (13): полный корпус — все 16 секций + book ✓ (#374(a)(b): `if` в теле async-функции не имел async-эмиссии — проваливался в sync visitStmt, вложенные return/throw/break/continue молча генерировали invalid C (`return v;` со значением в void poll, goto _cleanup мимо слотов); теперь ветви идут через `_emitAsyncStmt`-диспетчер с terminated save/restore (обе ветви завершают → весь if terminating); await-хост внутри ветви — E415 «hoist it above the branch» вместо тихой деградации await в вызов несуществующего символа (сканер `_collectAwaitStates` слоты резервировал, эмиттер не порождал; guard `_containsAwaitHost`/`_childStmtsOf`; автовыраженческие await поднимает lift-фаза); async-if без opt-narrowing эмитит эквивалентный `has_value ? x.value : …`-тернарник — 3 golden io/net на новую эмиссию, 23 golden — braced-формат однострочных if в async-циклах (семантика идентична); +2 кейса 10-async/async-fn/{if-early-return [R] gcc 0/3, err-await-in-if [E] E415}; 10:122→124; спека 10-async.md — раздел «if внутри async»). Прогон 2026-12-05 (12): полный корпус — все 16 секций + book ✓ (#372: ранние выходы из Arc-extraction happy-блока — `return`/`throw`/`break`/`continue`/пропагация вложенного throws-вызова обходили хвостовую `tsc_arc_release(a)` синтетического `if (ok)`-блока → heap-утечка (`tsc_debug_live_arcs()` = 1); теперь реестр живых extraction-Arc'ов `_arcLocalStack` + `_emitArcLocalReleases` на всех точках выхода, UAF-порядок: возвращаемое значение/throw-аргумент материализуются в temp ДО release; `break` внутри switch не флашает (адресует switch — двойного release нет), вне switch — флашает; хвостовая release эмитится только при возможности fallthrough (`_stmtTerminates`); +3 кейса 09-errors/cleanup/arc-value-slot-early-{return,throw,break} [R] gcc before/after=0; 09:124→127; попутно #373: 7 expected.c 13-build/strict/safe-math устарели после #371 (retain в X_new/super) — обновлены, 13:205✓; таблица секций синхронизирована с фактом раннера: 07:59→64, 09:119→127, 14:329→337 (догон #370/#371/#363-364); спека 09-cleanup.md — раздел Arc value-slot). Прогон 2026-12-05 (10): полный корпус — все 16 секций + book ✓ (#368: promoted static `new @heap`-класса — честный split-init вместо невалидного `static *_heap_0 = ...`-мусора: гейт `_isNewRuntimeInit` возвращает true для @heap-класса (malloc+temp = runtime по определению); `_deferredStaticInits` стал `Map<Stmt, string[]>` — temp-последовательность heap-new (malloc + конструирование) флашится в позиции объявления вместе с присваиванием, temp `_heap_N` — локаль init-скоупа, не static; fwd-парсер `_fwdNeeded` научился pointer-декларатору (`X *n` — имя сразу после `*`, раньше fwd оставалась tentative-дублем), declRe-зона `[^;=]*?` покрывает `*` декларатора; деструктор @heap-класса со string-полем для static-глобали не эмитится — lifetime программы, drop-точек нет; раннее чтение указателя до init-позиции видит NULL; +3 кейса 07-classes/classes/static-promoted-heap-{new,string-default,ctor} [R] gcc; 07:56→59; попутно таблица секций синхронизирована с фактом раннера: 03:600→601, 11:50→51, 14:328→329, 16:50→62 (догон #365); спека 06-functions.md — раздел «Split-init»). Прогон 2026-12-04 (9): полный корпус — все 16 секций + book ✓ (#355 п.13 — последний пункт: наблюдение ошибки spawn через join — раньше `await t.join()` при не-ok вызывал `Result_..._free(&env->result)` + `free(env)`: payload уничтожался, caller ошибки не видел (молчаливый дроп, CURRENT-FACT-пин mx-spawn-throw-observed); теперь join переиспользует маркерный механизм throw-сайтов `_asyncThrowSites` с расширенным элементом (`value: null, errCls: si.throwsTypeName`): в try — `if (!env->result.ok) { <слот> = {.ok=false, .error=env->result.error}; free(env); goto _catch_K; } free(env);` (слот — bind-слот либо локальный `Result_void_<Cls> _try_err_K`; класс слота — typed catch → errCls-фолбэк в slotErrCls-выводе; контракт сайта — siteCls из value?.New ?? errCls); вне try в throws-фн — payload-move в `self->_result` (`.error = env->result.error`, НЕ Result-move — value-типы caller/worker могут отличаться) + раскрутка (`goto _cleanup`/`_done=true`); класс spawn ≠ throws-класс фн → E415; вне try в не-throws фн → E415 «молчаливый дроп запрещён»; freeFn от env->result удалён с divert-пути (payload теперь переезжает, а не уничтожается — double free исключён); попутно вскрыта и починена рана порядка тип-деклараций: `_emitSpawnBlock` клал env-typedef через addTop (typedefs-секция мержится ПЕРЕД topLevel), а throws-фн клала свой Result-typedef в topLevel — spawn throws внутри throws-async-фн давал env РАНЬШЕ его же Result-поля = невалидный C; теперь Result+env spawn'а эмитятся в один sink topLevel рядом со state-структурой; +4 кейса 09-errors/matrix (mx-spawn-throw-join-{try [R] gcc «worker failed: disk», propagate [R] gcc boom, happy [R] gcc body/joined, errclass [E] E415}); mx-spawn-throw-observed перевёрнут [R]→[E] E415 (осознанное изменение CURRENT-FACT — пин молчаливого глотания); 3 matrix-теста переписаны в try-форму (payload-freed: payload→слот, after=0; skips-rest: throw всплывает в catch; nested-throw-spawn* / propagate-spawn (throw/) — try вокруг join, теперь реально ловят и печатают e.message); 1 expected.c регенерирован (11-concurrency/threads/thread-throws — порядок Result/env); 09:115→119). Прогон 2026-12-04 (8): полный корпус — все 16 секций + book ✓ (#355 п.12: аннотированная форма `Promise<T> throws` деградировала в `Result_void_Err` — isVoidReturn считал ЛЮБОЙ `Promise` void-возвратом, `.value`-чтения = BAD-C; теперь Promise<T> разворачивается до T (`Result_T_Err`), void остаётся только у `Promise<void>`; statement-форма `await Promise.all([...])` (wait-all без захвата результата) реализована в ExprStmt-группе: слоты + poll + notDone-гейт + failure-цикл по контракту деструктурированной формы (divert внутри try c awaitMeta-регистрацией для bind-слота, autoprop в `self->_result` вне try; allSettled/race/any `.ok` не проверяют — ошибки значения/first-wins); E415-ограничения групп Promise: биндинг всей группы в переменную (`const vals = ...` — нужен tuple-тип) и не-Ident items — метод-вызовы `l.load()` / promise в переменной (нужны method-state typing / stored-promise awaitables; раньше молча пропускались группой: нет слота → нет poll → зависание/BAD-C); общий helper `_validatePromiseGroupItems` во всех group-путях (VarDecl race/any, VarDestructArr, ExprStmt); фичи = issue #362; +6 кейсов 10-async (async/promise-annot-throws [R] gcc boom, promise-all/{err-vardecl-form, err-method-item, err-promise-var-item} [E] E415, stmt-await-throws-outside-try [R] gcc boom-a, stmt-await-in-try [R] gcc boom-a); 10:116→122). Прогон 2026-12-04 (7): полный корпус — все 16 секций + book ✓ (#355 п.11: throws-класс с пользовательским ctor — синтез `_new` в typedefs при `needsNew` затирал настоящий конструктор: эмитился однострочный `X_new(String msg)`, а call-site (`hasCtor`-ветка стоит ДО throws-ветки) звал его с реальными аргументами (`FetchError_new(42)`) = невалидный C; теперь ctor hoist'ится на уровень функции, синтез остаётся только при `!ctor`, спец-ветка isThrowsClass-методов удалена — throws-классы идут общим путём (ctor → `emitMethod(name:'new', returnTypeOverride)` с E412-проверками, методы, vtables), super(msg) доходит до `TscError _base` через стандартную эмиссию super-вызова; E415-арность (>)1 аргумента у синтезированного) не задета; 58 expected.c регенерированы (09-errors ×50, 11 ×1, 13-build ×7 — класс `AppError extends Error { constructor(msg){super(msg);} }`: однострочник `s` → многострочный `self`, перестановка из typedefs в fn-область); +2 кейса 10-async/promise/{throw-class-custom-ctor [R] gcc 42, throw-class-multi-arg-ctor [R] gcc 7/8080}; 10:114→116). Прогон 2026-12-04 (6): полный корпус — все 16 секций + book ✓ (#355 follow-up: value-класс-параметр функции — owned-локальный callee: раньше callee не освобождал параметр вообще (утечка heap-payload: live=1 после `take(a)`), теперь `X_free(&p)` теми же маршрутами, что и локали (конец скоупа / returns / goto-cleanup; буфер `_pendingParamCleanups` наполняется в emitFuncBody, съедается visitBlock после push фрейма тела; подавление при `return p;` через `_suppressCleanupFor` — отдача владения наружу); критерий — только юзер-классы (флаг `_userClass` в ClassMeta): синтетические shape (`_anon_*`, Pick/Omit/Partial, deferred destructuring) НЕ освобождаются — могут алиасить заимствованные поля (double-release) и не имеют typedef в C; затирание источника move-аргумента call-site расширено с let на параметры (`pass(a)→take(a)` — переадресация, double-free исключён) и const+strict (W008 уже предупреждал — теперь честно затирает C-слот); E106-мина: deferredAnon typeAnn без `_internal` врывался E106 «String is not a valid TSC type» при первом резолве полей через `_ensureClassFree→_getStringFields`; +3 кейса: 04-ownership/{move-param-class-freed [R] live=0, warn-move-const-arg-strict}, 06-functions/move-param-forward; 4 expected.c регенерированы (move-to-fn, move-out-of-field, box-class-user, mx-sync-rethrow-wrap-call — дифф только перестановка `X_free` выше user-функции, тело wrapErr без free: подавление на `return e;`); 04:134→136, 06:139→140). Прогон 2026-12-04 (5): полный корпус — все 16 секций + book ✓ (#355 п.10: присваивание элементу массива классов — `arr[i] = it` было поверхностной C-копией (cleanup источника + поэлементный free массива = double release), теперь retain-copy контракт зеркально field-assign #354: temp + retain заимствованного RHS + `X_free(&arr.data[i])` старого элемента + move темпа; ветка стоит ПОСЛЕ append-идиомы `a[a.length]=v` (push-макрос растит length, регистрирует cleanup, сбрасывает arraySize — её перехват ломал mx-container-array-of-errors: checked-get + потеря cleanup + запись мимо length); `arr.push(it)` класс-элемента — move теперь честный в C: `it = (Item){0};` через `_postStmtCleanups` (раньше язык помечал E002, а C не затирал = double release), const-источник → E003 / strict W008 + zero-out (как call-args); `Array<@heap-класс>` — интерим E416 в new Array/литерале (элемент резолвится в `X *`, структура/макросы/member-access расходятся — невалидный C; фича = issue #361, хранить по значению или Ref/Arc); +4 кейса 08-collections/arrays (arr-index-assign-class [F], push-class-move-zero [F], err-push-const-class [E]), 07-classes/classes/err-array-of-heap-class [E]; 07:53→54, 08:257→260). Прогон 2026-12-04 (4): полный корпус — все 16 секций + book ✓ (#355 п.9: move из поля объекта — `let b = o.inner` для owned-поля раньше был поверхностным C-copy (`Inner b = o.inner;` без затирания) → cleanup объекта и нового владельца дважды освобождают один payload; теперь слот поля затирается `memset(&o.inner, 0, sizeof(Inner));` + borrow-check Member-источника: const-объект → E003 (strict: W008), `Ref<T>`-параметр → E004; strict W008 для Ident-источника теперь честно затирает C-слот источника (раньше предупреждение разрешало move, а C-копия оставалась — double free); затирание только для C-затираемых деклараций (helper `_moveZeroableC`: классы/структуры подавляют C-const — затираемы, `Array_` interior-mutable — затираема, tuples и скалярные алиасы сохраняют C-`const` — E003 даже в strict, запись была бы UB); string-поле `let s = o.label` — retain-копия как раньше; повторное чтение перемещённого поля — E006 как раньше; +2 кейса 07-classes/classes/{move-out-of-field [F] c memset-строкой, err-move-out-of-const-field [E]}, 1 expected.c регенерирован (04-ownership/warn-move-const-strict — добавилось затирание источника); попутно найдена отдельная дыра Array_-move (shared-handle copy без E002/cleanup) — issue #360; 07:51→53). Прогон 2026-12-04 (3): полный корпус — все 16 секций + book ✓ (#355 п.8: циклические классы — @heap-деструктор string-release по значению handle (`n->name` без `&` — раньше ВСЕ @heap-классы со string-полем не компилировались), +1 кейс 14-stdlib/heap/desktop-heap-string-field [R]; value-цикл полей классов → error[E129] вместо тихого невалидного C (opt_X над незавершённым типом): прескановый DFS после Phase A по ctx.classes (value-рёбра — голый класс и `X | null` opt_-обёртка; @heap/Ref/Arc/Weak/коллекции — указательные, циклы легальны; + embedded superclass; generic-инстансы вне охвата), +2 кейса 07-classes/classes/err-value-cycle{,-mutual} [E]; деструктор @heap не каскадирует по указательным полям — alias-без-владения как в спеке; 07:49→51, 14:327→328). Прогон 2026-12-04 (2): контрольный — 03-types 600 ✓, 04-ownership 134 ✓, 07-classes 49 ✓, 08-collections 257 ✓ (#355 п.7: DU class-payload per-tag free-каскад — <Field>_free(&self->f) в кейсе активного тега, поле нескольких вариантов освобождается в каждом; DU без String-полей раньше не эмитил _free вовсе (вызов undeclared = BAD-C); DU-литерал в присваивании — тег enum-константой + compound literal (Ev){…}: assign-поза раньше затирала _expectedType в null для не-decimal LHS (resolveDecimalBase), тег шёл STR_LIT в enum-слот; +2 кейса 03-types/discriminated-union (class-payload-free, class-field-du-cascade [R] live-strings before/after=0)). Прогон 2026-12-04 (1): контрольный — 09-errors 115 ✓, 10-async 114 ✓, 11-concurrency 50 ✓ (#355 п.6: worker `spawn throws T` — полноценная throws-функция: контекст throws установлен на тело worker'а, вложенные throw (if/while) идут штатным throws-путём вместо tsc_throw-abort (для классовых payload даже не компилировшегося), `helper()?` из worker'а — обычное ?-распространение вместо E415 «does not declare throws»; throws-выходы переписываются в канал `env->result = …; return NULL;` (двухформенный пост-патч: собственный return и однострочный if-exit); happy-завершение пишет маркер ok=true (env malloc'ится необнулённым); общий хвостовой return NULL не дублируется после переписанного exit; контракт класса throw — E415 для sync-функции И worker'а (чужой класс раньше молча проваливался в Result-union с индексом -1 = BAD-C); спец-ветка top-level Throw в _emitSpawnBlock удалена — всё через visitStmt; +4 кейса 09-errors, 3 expected.c регенерированы (формат exit-строки)). Прогон 2026-12-03 (6): контрольный — 10-async 114 ✓, 09-errors 111 ✓ (#355 п.4: ранние выходы из async catch-арма — break/continue (включая вложенные в if/switch) и labeled-переходы флашат живой bind-слот перед goto, как sync-пути; continue входит в catchEndsControl — arm-end free не эмитится мёртвым кодом; switch в async (в теле и в catch-арме) — if/else-форма через _emitAsyncRegStmt→_emitAsyncSwitch: break-в-кейсе завершает кейс, а не цикл (раньше sync C-switch + async-подмена метки ломали цикл); continue-в-кейсе использует _asyncContinueStack (старый lookup в мёртвом actx.loopLabels глотал continue молча); +3 кейса 10-async, 1 expected.c регенерирован). Прогон 2026-12-03 (5): полный корпус — все 16 секций + book ✓ (#355 п.3: await внутри finally — все позы эмиссии finally маршрутизируются через async-эмиттер (слот + poll + контракт вместо bare `*_awaitable(...)`), await'ы finally сканируются в SM struct; no-catch try: propagation в self->_result ДО finally (локальный `_try_err_K` не переживает remount poll через await в finally), err-копия и happy-копия finally шарят await-слоты через awaitIdx-rollback (case-номера не откатываются); implicit done throws-фн пишет ok=true (иначе zero-union читается как ok=false — найден и починен попутно); throws-await в finally non-throws фн — E415; таблица секций синхронизирована с фактом раннера: 03:598, 04:134, 10:111, 16:50; +6 кейсов 10-async, 4 expected.c регенерированы). Прогон 2026-12-03 (4): полный корпус — все 16 секций + book ✓ (#355 п.5: синхронный throw внутри async try — divert в catch через слот ошибки try (bind-слот либо локальный Result_void_<Cls> _try_err_K для throw-only try), вложенные throw (if/while) тем же маршрутом; throw вне try в throws-фн — autoprop в self->_result; dead-catch — catch не эмитится, если try не может упасть; throw new X / catch (e: X) в async-контексте регистрируют X как throws-класс (sync-код не затронут); E415: несовпадение класса throw с слотом try, throw в non-throws async вне try; +8 кейсов 10-async). Прогон 2026-12-03 (3): полный корпус — все 16 секций + book ✓ (#355 п.2: throws-class contract — 7 поз десинхрона caller/closed в E415: sync `?`/bare-call покрытие класса и union-правила (идентичный union → raw, иначе E415), sync catch-тип против throws вызова + Error→TscError нормализация, multi-catch arm-индекс по позиции класса в union (не по позиции catch), async autoprop/try-no-catch/catch-param контракт, union throws в async → E415; лишние аргументы throws-конструктора → E415 вместо тихой потери; +8 кейсов 09-errors, +6 кейсов 10-async). Прогон 2026-12-03 (2): полный корпус — все 16 секций + book ✓ (#355 п.1: унифицированная divert-нормализация — каждый не-bind throws-await divert внутри try переписывается в struct move в bind-слот; Promise.all-нормализация слита с try-уровневой; гетерогенные Result-типы в одном try → E415; +4 кейса 10-async). Прогон 2026-12-03: полный корпус — все 16 секций + book ✓ (#354 scope-exit: honest async catch с divert'ами и arm-end free, Promise.all divert + нормализация слота, spawn throws env/join, ownership-aware class-field assign, X_free-каскад, array push/free классовых элементов, throw-Ident move; ~15 expected.c регенерированы). Прогон 2026-11-30: полный корпус — все 16 секций + book ✓ (#318: Result typecheck — +9 кейсов 09-errors; 11 кейсов переведены с console auto-unwrap на явный `!`). Прогон 2026-11-03: полный корпус ✓ (fix: bigint mixing, +5 кейсов). 2026-11-04: `@struct` разрешён на всех платформах (#236).

## Roadmap

Roadmap реализации отслеживается в GitHub Issues:

| Epic | Фаза | Что |
|------|------|-----|
| [#72](https://github.com/tsclang/tsclang/issues/72) | 12 — Stdlib | Buffer methods, std/* gaps |
| [#73](https://github.com/tsclang/tsclang/issues/73) | 13 — Decorators | Descriptor API, comptime types |
| [#74](https://github.com/tsclang/tsclang/issues/74) | 14 — Reactive | Signal/effect/computed API |
| [#75](https://github.com/tsclang/tsclang/issues/75) | 15 — Regex | NFA engine, PCRE bridge |
| [#76](https://github.com/tsclang/tsclang/issues/76) | 16 — LSP | Diagnostics, full protocol |
| [#77](https://github.com/tsclang/tsclang/issues/77) | 17 — Linter | More rules, auto-fix |
| [#78](https://github.com/tsclang/tsclang/issues/78) | 18 — Optimizer | Borrow elision, more passes |
| [#79](https://github.com/tsclang/tsclang/issues/79) | 19 — IO/Net/WS | Full networking library |
| [#80](https://github.com/tsclang/tsclang/issues/80) | Meta | Spec completeness audit |

Фазы 0–11 (core compiler, types, ownership, errors, modules, async, concurrency, CLI, package manager) — полностью реализованы.
