## Type Aliases

> Spec status: unverified · #205

`type` — compile-time алиас, не генерирует новый тип в C:

```typescript
// 1. Алиас примитива — читабельность
type UserId = i32;
type Timestamp = i64;

function getUser(id: UserId): User { ... }  // UserId = i32 в C

// 2. Алиас объекта — эквивалентен data-only interface, генерирует typedef struct
type Point = { x: f64, y: f64 };     // → typedef struct { double x; double y; } Point;
let p: Point = { x: 1.0, y: 2.0 };  // ok — Point struct

// 3. Nullable тип (единственный допустимый union)
type Nullable<T> = T | null;  // generic алиас

// ❌ ЗАПРЕЩЕНО: non-nullable union
// type StringOrInt = string | i32;       // ошибка компилятора
// function process(x: string | i32) {}  // ошибка компилятора

// ✅ Полиморфизм через interface:
interface Shape { area(): f64 }
class Circle implements Shape { r: f64; area(): f64 { return Math.PI * this.r * this.r; } }
class Rect implements Shape { w: f64; h: f64; area(): f64 { return this.w * this.h; } }
function process(x: Shape): void { ... }

// 4. Тип функции — для колбэков
type Callback = (x: i32) => void;
type Comparator<T> = (a: Ref<T>, b: Ref<T>) => number;

function sort(arr: Mut<i32[]>, cmp: Comparator<i32>): void { ... }
```

- `type Point = { ... }` — гарантированно `typedef struct`, методы запрещены; `interface Point { ... }` без методов — тоже `typedef struct`, но методы можно добавить позже
- `type UserId = i32` — compile-time алиас примитива, нового C типа нет; `UserId` и `i32` взаимозаменяемы
- `T | null` — единственный допустимый runtime union; любой non-nullable runtime union (`string | i32`, `A | B`) — **ошибка компилятора**
- Для полиморфизма — class-иерархия (`abstract class`) или discriminated union через enum

### Рекурсивные типы

Рекурсивные type aliases и interfaces (struct) поддерживаются через forward declaration в C:

```typescript
type Tree = {
    value: i32;
    left: Arc<Tree>;
    right: Arc<Tree>;
};
```

```c
typedef struct Tree Tree;
struct Tree { int32_t value; Tree * left; Tree * right; };
```

- **Ref\<Self\>** → `const T *` (immutable pointer) — OK
- **Mut\<Self\>** → `T *` (mutable pointer) — OK
- **Arc\<Self\>** → `T *` (managed pointer) — OK
- **By-value Self** (`field: Self`) — **ошибка компилятора**: бесконечный размер; используйте Ref/Arc/Mut для indirection

Компилятор автоматически определяет self-reference и cross-reference, эмитит `typedef struct Name Name;` для всех нужных типов перед их определениями. Тот же механизм работает для мутуальной рекурсии и смешанных type alias + interface:

```typescript
type A = { b: Arc<B> };
type B = { a: Arc<A> };
```

```c
typedef struct B B;
typedef struct A A;
struct A { B * b; };
struct B { A * a; };
```

## Generic Type Aliases

`type` с type-параметрами мономорфизируется **в точке использования**: аргументы подставляются в тело алиаса (AST → AST), после чего тело резолвится обычным путём. Инстанс — ровно то, что получилось бы, если написать тело вручную с конкретными типами; отдельной дженерик-машины у алиасов нет.

### Прозрачные инстансы

Тело, резолвящееся в существующий C-тип, нового типа не создаёт:

```typescript
type Nullable<T> = T | null;
let a: Nullable<i32> = 42;          // → opt_i32
let r: Nullable<Ref<Node>> = null;  // → const Node * — указатели nullable сами
                                    //   по себе, opt_-обёртка не вкладывается

type Id<T> = T;
let b: Id<u8> = 7;                  // → uint8_t

type ReaderOf<T> = Ref<T>;
function view(n: ReaderOf<Node>): i32 { return n.value; }
// сигнатура в C: int32_t view_ref_Node(const Node *n) — авто-& при вызове,
// borrow-проверки работают как с прямым Ref<Node>
```

Wrapper-семантика после подстановки **не ослабляется**: `type Box<T> = Arc<T>` + `Box<i32>` даёт ту же ошибку E106, что и `Arc<i32>` напрямую (Arc требует non-primitive).

### Именованные инстансы struct/tuple

Тело-объект (или tuple) генерирует именованный typedef по C-типам аргументов — так же, как `Array_T`:

```typescript
type Pair<A, B> = { a: A; b: B };
const p: Pair<i32, string> = { a: 1, b: "x" };
```

```c
typedef struct { int32_t a; String b; } Pair_i32_string;
```

- Имя инстанса — `<Alias>_<идентификаторы C-типов аргументов>`: `Pair<i32, string>` → `Pair_i32_string`, `Tree<i32>` → `Tree_i32`
- Один инстанс эмитится один раз — кеш по (алиас, C-типы аргументов)
- Поля инстанса проходят полный путь struct-алиаса: авто-free строковых полей, ownership, пустые литералы полей (`kids: []`) типизированы полем

```typescript
type Tup<A, B> = [A, B];        // tuple-тело → тот же именованный инстанс
let t: Tup<i32, f64> = [1, 2.5];  // → typedef struct { int32_t _0; double _1; } Tup_i32_f64;
```

### Рекурсивные generic-алиасы

Рекурсия через indirection (`T[]`, `Ref<T>`, `Arc<T>`) работает через forward declaration:

```typescript
type Tree<T> = { value: T; kids: Tree<T>[] };
const leaf: Tree<i32> = { value: 1, kids: [] };
```

```c
typedef struct Tree_i32 Tree_i32;
typedef struct { Tree_i32 *data; size_t length; size_t capacity; } Array_Tree_i32;
struct Tree_i32 { int32_t value; Array_Tree_i32 kids; };
```

By-value рекурсия (`type Bad<T> = { x: Bad<T> }`) — ошибка E107: бесконечный размер.

### Ошибки

| Ситуация | Ошибка |
|----------|--------|
| Использование без аргументов: `let x: Nullable` | E120 — requires type argument(s) |
| Неверная арность: `Pair<i32>` (ожидалось 2) | E120 — expects N type argument(s), got M |
| Wrapper-запрет наследуется: `Box<i32>` где `type Box<T> = Arc<T>` | E106 |

### Не поддерживается

- Default type params (`type Res<T, E = ErrCode>`) — синтаксическая ошибка парсера; будущее расширение
- Constraints на type-параметры алиаса (`<T extends Shape>`) — не парсится

## String Literal Union

String literal union — **compile-time концепция**. В runtime не существует — компилируется в C enum.

```typescript
type Dir = "north" | "south" | "east" | "west"
type Status = "ok" | "error" | "pending"

let d: Dir = "north"   // ok
d = "up"               // ошибка компилятора: "up" не входит в Dir
```

```c
typedef enum { Dir_north, Dir_south, Dir_east, Dir_west } Dir;

static const char* const Dir_values[] = {
    [Dir_north] = "north",
    [Dir_south] = "south",
    [Dir_east]  = "east",
    [Dir_west]  = "west"
};
```

**Конверсия в string — явная:**

```typescript
const s1 = d.toString()   // "north" — читаемо
const s2 = d as string    // "north" — кратко
```

Автоконверт запрещён — в C это скрытый `Dir_values[d]`, overhead должен быть виден в коде.

**Где разрешён string literal union:**

| Позиция | Разрешено |
|---------|-----------|
| `type` alias с именем | ✅ единственная позиция объявления |
| Тип параметра функции (по имени алиаса) | ✅ |
| Generic параметр (`keyof`, `Pick`, `Record`) | ✅ |
| Инлайн-аннотация `let x: "a" \| "b"` | ❌ error[E109] — множеству нужно имя для E114-трекинга (то же правило, что у numeric) |
| Runtime union с другим типом (`Dir \| i32`) | ❌ |
| Автоконверт в `string` | ❌ |

### Nullable string literal union

`type Maybe = "yes" | "no" | null` — SLU-енум, обёрнутый в общую optional-модель (`opt_`):

```typescript
type Maybe = "yes" | "no" | null;

const m: Maybe = "yes";       // const opt_Maybe m = {true, Maybe_yes};
const n: Maybe = null;        // const opt_Maybe n = {false, 0};
if (m != null) {              // if (m.has_value)
    console.log(m == "yes");  // tsc_out_bool(m.value == Maybe_yes);
}
```

```c
typedef enum { Maybe_yes, Maybe_no } Maybe;
static const char *Maybe_values[] = { "yes", "no" };
typedef struct { bool has_value; Maybe value; } opt_Maybe;
```

Сравнение со значением (`m == "yes"`) вне narrowing-ветки компилируется в `m.has_value && m.value == Maybe_yes`; для `!=` инвертируется всё выражение целиком — `null` не равен ни одному значению (семантика TS). Значение вне множества — error[E114]; инлайн-юнион — error[E109].

## Boolean Literal Union

`true | false` — **коллапс в `bool`** (как TypeScript упрощает объединение всех литералов базового типа обратно в базовый тип). Носитель — `bool`, отдельного C-типа не создаётся.

```typescript
type Bool = true | false;

const a: Bool = true    // const bool a = true;
const b: Bool = false
```

**С `null`** — общая optional-модель:

```typescript
type Flag = true | false | null   // opt_bool
const f: Flag = null              // const opt_bool f = {false, 0};
```

**Разрешённые позиции:**

| Конструкция | Статус |
|---|---|
| `type Bool = true \| false` | ✅ коллапс в `bool` |
| `true \| false \| null` | ✅ `opt_bool` |
| Прямая аннотация `let x: true \| false` | ✅ `bool` |
| Строгое подмножество (`type T = true`) | ❌ error[E109]: must include both true and false |
| Смешение (`true \| 1`, `true \| "a"`) | ❌ error[E109] |

Строгие подмножества (`type T = false` — валидно в TS) не поддержаны: для `bool` нет носителя-диапазона, и одноэлементное множество не даёт проверимой семантики — error[E109] остаётся. Для чисел строгие подмножества работают (см. Numeric Literal Union).


## Numeric Literal Union

Numeric literal union — **compile-time множество значений** поверх числового носителя. В C это не enum, а `typedef` носителя: значения — настоящие числа носителя, арифметика следует носителю.

```typescript
// Неявный носитель = number (defaultNumber профиля: desktop f64, AVR/NES i16)
type Status = 1 | 2;              // ≡ type Status: number = 1 | 2

// Явный носитель (П3-дивергенция из TS: синтаксис type N: T)
type Small: u8 = 1 | 255;         // typedef uint8_t Small;
type Signed: i16 = -5 | 10;       // отрицательные литералы разрешены
type Half: f32 = 0.5 | 1.5;       // дробные литералы разрешены
type Price: d8 = 10.5 | 99.9;     // decimal

const s: Status = 1;              // const Status s = 1;
let t: Status = 2;
t = 3;                            // ошибка E114: "3" не входит в Status
const a: Small = 255;             // ok — 255 входит и влезает в u8
const n = s + 1;                  // const double n = s + 1; — арифметика носителя

// Nullable — носитель, обёрнутый в opt_ (та же optional-модель, что T | null)
type Level = 1 | 2 | null;        // typedef <carrier> Level; + opt_Level

const l: Level = 2;               // const opt_Level l = {true, 2};
let empty: Level = null;          // opt_Level empty = {false, 0};
empty = 1;                        // empty = (opt_Level){true, 1};
console.log(l == 2);              // l.has_value && l.value == 2
```

**Носители:** `number`, `i8`..`i64`, `u8`..`u64`, `f32`, `f64`, `d8`..`d64`, `usize`, `isize`. Носитель обязан быть числовым (`type W: string = 1 | 2` — error[E109]).

**Проверки:**

| Проверка | Код | Пример |
|---|---|---|
| Литерал вне носителя | error[E101] | `type Big: u8 = 1 \| 300` — 300 переполняет u8 |
| Дробный литерал в целом носителе | error[E101] | `type X: u8 = 0.5 \| 1` |
| Значение вне множества (объявление) | error[E114] | `const s: Status = 3` |
| Значение вне множества (присваивание) | error[E114] | `s = 3` |
| Nullable: значение вне множества | error[E114] | `const l: Level = 3` при `type Level = 1 \| 2 \| null` |
| Смешение с другими типами | error[E109] | `type M = 1 \| true`, `type N = 1 \| "a"` |
| Нечисловой носитель | error[E109] | `type W: string = 1 \| 2` |
| Inline union без имени алиаса | error[E109] | `const x: 1 \| 2 = 1` — множеству нужно имя для E114-трекинга |
| Non-nullable runtime union | error[E109] | `type U = i32 \| f64` — используйте literal union, `T \| null` или interface |

Члены сравниваются **числово**: `1` матчится с членом `1.0`.

**Печать:** numeric literal union (и любой scalar alias `type UserId = i32`) печатается как его носитель — `console.log(id)` → `tsc_out_i32(id)`.

**Где разрешён numeric literal union:**

| Позиция | Статус |
|---|---|
| `type` alias с именем | ✅ единственная позиция объявления |
| Прямая аннотация `let x: 1 \| 2` | ❌ error[E109] — нет имени для множества |
| `T \| null` (nullable) | ✅ `opt_<Name>` поверх носителя |
| Арифметика | ✅ результат — носитель (number/u8/…) |

**Дивергенция из TS (П3):** TS вывел бы минимальный вмещающий тип литералов и допускает inline-аннотации. TSClang выбирает предсказуемый явный носитель (дефолт `number`), потому что смена множества не должна молча менять C-тип на bare metal, а inline-объединения без имени не обеспечивают проверку множества. Синтаксис `type N: T = …` — заготовка под будущий enum-underlying (`enum Color: u8`).


## Discriminated Unions

Union of object literals с **общим тег-полем** компилируется в tagged struct — безопасный выбор варианта без boxed-динамики. Правила детекта тега:

- каждый лист юниона — object literal (`{ … }`);
- листья делят **одно поле**, чей тип во всех листьях — литерал одного kind (`bool` или `string`);
- значения тега **попарно различны**.

```typescript
type Res = { ok: true; value: i32 } | { ok: false; error: i32 };

const r: Res = { ok: true, value: 42 };
if (r.ok) {
    console.log(r.value);   // безопасно: тег проверен
}
```

```c
typedef struct { bool ok; union { int32_t value; int32_t error; }; } Res;

Res r = { .ok = true, .value = 42 };
if (r.ok) {
    tsc_out_f64((double)(r.value));
    tsc_out_ch('\n');
}
```

**Строковый тег** даёт енум с константами `<Name>_<tag>` — сравнение `s.kind == "circle"` компилируется в `s.kind == Shape_circle` (маппинг как у string literal union):

```typescript
type Shape = { kind: "circle"; r: f64 } | { kind: "rect"; w: f64; h: f64 };

const s: Shape = { kind: "circle", r: 2.5 };
if (s.kind == "rect") {
    console.log(s.w);
}
```

```c
typedef enum { Shape_circle, Shape_rect } Shape_tag;
static const char *Shape_tag_values[] = { "circle", "rect" };
typedef struct { Shape_tag kind; union { double r; struct { double w; double h; }; }; } Shape;
```

**Payload-слоты.** Каждый не-теговский поле варианта получает один C `union`-слот по имени. Одно имя поля в разных вариантах должно иметь один C-тип — иначе error[E109]. Вариантные наборы полей записаны в реестре (`tagVariantFields`): `_free` релизит только payload **активного** варианта (`switch` по тегу) — String-поля через `tsc_string_release`, классовые — каскадом `<Field>_free(&self->f)` (#355 п.7: раньше классовые payload вообще не каскадились, а DU без String-полей не эмитил `_free` вовсе — вызов был undeclared). Поле, общее для нескольких вариантов, освобождается в каждом — активен всегда ровно один arm. Класс-поле типа DU каскадится как обычное классовое поле: `Holder_free` → `Ev_free` → per-tag.

**DU-литерал в присваивании.** `h.ev = { kind: "err", … }` — та же эмиссия, что в декларации: тег-строка → enum-константа (`Ev_err`), литерал оборачивается в compound literal `(Ev){ … }` (#355 п.7: раньше тег эмитился как `STR_LIT("err")` в enum-слот — invalid C).

**Ownership / W016.** Чтение payload-поля без чтения тега в той же функции — warning[W016] (эвристика как у W014: факт чтения `.tag` в функции снимает предупреждение, позиция не важна). Сужения типов через `typeof`-подобные механизмы **нет** — единственный способ узнать активный вариант это тег (см. дивергенции в 01-design).

**Generic:** `type Res<T, E> = { ok: true; value: T } | { ok: false; error: E }` — монорфизация как у struct-инстансов: `Res<i32, string>` → именованный инстанс `Res_i32_string` (кеш инстансов до эмита — рекурсивные типы работают).

**Ошибки:**

| Ситуация | Код |
|---|---|
| Юнион object-литералов без валидного тега (нет общего поля / тег не литерал / дубликаты значений) | error[E109] с подсказкой про тег |
| `let s: Shape = { kind: "hexagon", … }` — значение вне tagMembers | error[E114] |
| Тег-поле в object literal не литерал нужного kind (`kind: 42`) | error[E414] |
| Payload-имя с разными C-типами в разных вариантах | error[E109] |
| Методы в variant-объекте | error[E414] — `type` не содержит методов |


## Utility Types

Utility types — **compile-time type operators**. В C не существуют: компилятор разворачивает их в конкретные struct/enum на этапе type checking.

### Generic functions — правило А+Б

```typescript
// ✅ А: type alias — всегда разрешён
type UserName = Pick<User, "name">
type PartialConfig = Partial<Config>

// ✅ Б: utility type в позиции параметра generic function
function log<T>(obj: Pick<T, "name">): void {
    print(obj.name)
}
function merge<T>(base: T, patch: Partial<T>): T { ... }

// ❌ utility type в return type generic function
function pick<T, K extends keyof T>(obj: T, key: K): Pick<T, K>
// ошибка: Pick с runtime-key в return type невозможен в C
```

Запрет на return type с generic key — потому что `{ [key]: obj[key] }` невозможно в C (нет динамического доступа к полям).

### keyof

`keyof T` — compile-time оператор, возвращает string literal union ключей типа. Работает только внутри utility types и type aliases.

```typescript
type User = { name: string; age: i32 }

keyof User  // → "name" | "age"
```

Не может использоваться в runtime выражениях.

### Partial\<T\>

Все поля становятся optional.

```typescript
type User = { name: string; age: i32 }
type PartialUser = Partial<User>
// → { name?: string; age?: i32 }
```

```c
typedef struct {
    opt_string name;  // bool has_value + string
    opt_i32    age;
} PartialUser;
```

### Required\<T\>

Все поля становятся обязательными. Обратный к `Partial`.

```typescript
type User = { name?: string; age?: i32 }
type RequiredUser = Required<User>
// → { name: string; age: i32 }
```

### Readonly\<T\>

Все поля становятся константными.

```typescript
type User = { name: string; age: i32 }
type ReadonlyUser = Readonly<User>
```

```c
typedef struct {
    const char* const name;
    const int32_t     age;
} ReadonlyUser;
```

### NonNullable\<T\>

Убирает `null` из типа.

```typescript
type T  = string | null
type NN = NonNullable<T>  // → string
```

### Pick\<T, K\>

Выбирает подмножество полей. `K` — string literal или literal union (не переменная).

```typescript
type User = { name: string; age: i32; email: string }
type UserName    = Pick<User, "name">
// → { name: string }

type UserContact = Pick<User, "name" | "email">
// → { name: string; email: string }
```

### Omit\<T, K\>

Исключает поля. Обратный к `Pick`.

```typescript
type UserPublic  = Omit<User, "passwordHash">
type UserMinimal = Omit<User, "age" | "email">
```

### Record\<K, V\>

| K | Результат |
|---|-----------|
| Literal union (`"x" \| "y"`) | `typedef struct` |
| `enum` | `typedef struct` |
| `string` | `Map<string, V>` (runtime) |

```typescript
type Coords  = Record<"x" | "y", f64>       // → struct { f64 x; f64 y; }
type Point3D = Record<Axis, f64>             // → struct по enum Axis
type StrMap  = Record<string, i32>           // → Map<string, i32>
```

```c
// Record<"x" | "y", f64>
typedef struct { double x; double y; } Coords;

// Record<Axis, f64>  (enum Axis { X, Y, Z })
typedef struct { double x; double y; double z; } Point3D;
```

### ReturnType\<T\>

Извлекает return type функции. `T` — function type или `typeof function`.

```typescript
function foo(): string { ... }
type R = ReturnType<typeof foo>  // → string
```

### Parameters\<T\>

Параметры функции как tuple.

```typescript
function foo(x: i32, y: string): void { ... }
type P = Parameters<typeof foo>  // → [i32, string]
```

### Awaited\<T\>

Unwrap async/Promise типа (рекурсивно).

```typescript
async function fetchData(): Promise<User> { ... }
type U = Awaited<ReturnType<typeof fetchData>>  // → User
type B = Awaited<Promise<Promise<i32>>>         // → i32
```

### Не поддерживаемые

| Utility | Причина |
|---------|---------|
| `Extract<T, U>` | Требует conditional types |
| `Exclude<T, U>` | Требует conditional types |
| `InstanceType<T>` | Нет constructor type concept |
| `ThisParameterType<T>` | Нет OOP `this` semantics |
| `Uppercase<T>` / `Lowercase<T>` | Template literal types |

### Примеры

```typescript
// Partial для конфигурации со значениями по умолчанию
type Config = { host: string; port: i32; timeout: i32 }

function createConfig(overrides: Partial<Config>): Config {
    return {
        host:    overrides.host    ?? "localhost",
        port:    overrides.port    ?? 8080,
        timeout: overrides.timeout ?? 30000
    }
}

// Pick для публичного API
type User = { id: i32; name: string; email: string; passwordHash: string }
type PublicUser = Pick<User, "id" | "name" | "email">

function getUser(id: i32): PublicUser { ... }

// Record для векторов
type Vec3 = Record<"x" | "y" | "z", f64>

function normalize(v: Vec3): Vec3 {
    const len = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z)
    return { x: v.x / len, y: v.y / len, z: v.z / len }
}

// Utility type в параметре generic function (Вариант Б)
function merge<T>(base: T, patch: Partial<T>): T {
    // компилятор знает конкретный T на call site
    ...
}
```

