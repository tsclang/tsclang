# TSClang — Декораторы

> Spec status: unverified · #205

## Философия

Декораторы — языковой примитив, не фреймворк. Три базовые конструкции
дают достаточно выразительности, чтобы поверх них построить любой фреймворк
(роутинг, DI, валидация, guards, interceptors, middleware).

Главный принцип — **явность**: декоратор локально трансформирует код,
а связь между компонентами выстраивается через explicit bootstrap, не через
магическую глобальную регистрацию.

```
Язык (primitives)
  └── decorator function + descriptor API + meta
        └── Пользовательские декораторы
              └── Библиотеки / фреймворки
```

---

## Синтаксис применения

Декораторы применяются к следующей за ними синтаксической конструкции.
Форматирование не важно — в строку или многострочно, результат одинаков:

```ts
// Всё это эквивалентно
@one @two @three method() { ... }

@one
@two
@three
method() { ... }

@one @two
@three method() { ... }
```

Декоратором может быть любой callable с правильной сигнатурой.
`decorator function` — форма объявления именованного декоратора.

### Места применения

```ts
@classDecorator
class Foo {
  @propDecorator
  name: string;

  @methodDecorator
  greet(@paramDecorator msg: string): void { ... }
}

@functionDecorator
function standalone(x: number): number { ... }
```

Сигнатура декоратора определяет к чему он применяется:

| Применение | Сигнатура |
|-----------|-----------|
| Класс | `(cls: ClassDesc): ClassDesc` |
| Метод | `(cls: ClassDesc, key: string, desc: MethodDesc): MethodDesc` |
| Свойство | `(cls: ClassDesc, key: string, desc: PropDesc): void` |
| Параметр | `(cls: ClassDesc, key: string, param: ParamDesc): void` |
| Standalone-функция | `(desc: FunctionDesc): FunctionDesc` |

Применение не туда — ошибка компилятора:

```ts
decorator function methodOnly(cls: ClassDesc, key: string, desc: MethodDesc): MethodDesc { ... }

@methodOnly   // error: @methodOnly expects a class method, not a standalone function
function foo() { }
```

### Неизвестные имена и декоратор не на объявлении

Декоратор перед **не-объявлением** (выражением, statement'ом) — синтаксическая
ошибка парсера: `SyntaxError: decorator '@x' must precede a declaration`.
Декорировать можно class, function, let/const/var и export-объявления.

Имя декоратора, которое не является ни **встроенным** (`@static`, `@readonly`,
`@platform`, `@struct`, `@pool`, `@heap`, `@arena`, `@alloc`, `@packed`, `@align`, `@isr`,
`@stack`), ни объявленным в файле (`decorator function` или любой callable,
применённый через `@`) — **warning[W015]: unknown decorator — ignored**.
Объявление компилируется без него. Молчаливое игнорирование (#233) скрывало
опечатки (`@sttic`) и ещё не реализованные декораторы (`@signal`, `@inline`) —
теперь компилятор сообщает об этом явно. Dotted-имя (`@a.b`) — всегда
unknown: все встроенные декораторы плоские, имена `decorator function` точек
не содержат.

Strict-правило `no-unknown-decorator` (см. [13-strict-mode.md](../13-build/13-strict-mode.md))
эскалирует W015 в **error[E420]**.

```ts
@signal          // warning[W015] — не реализован, класс скомпилируется без него
class Emitter { v: i32 = 1 }

@log             // ok — decorator function объявлен в файле
function f(): void { ... }

@marker          // SyntaxError: decorator '@marker' must precede a declaration
console.log(1)
```

Тесты: `15-decorators/errors/err-decorator-not-on-decl`,
`15-decorators/decorators/warn-unknown-decorator`,
`15-decorators/decorators/strict-unknown-decorator` (#233).

---

## Определение декоратора

Декоратор объявляется через `decorator function`. Выполняется во время компиляции,
получает дескриптор, возвращает (опционально) модифицированный дескриптор.

Тело декоратора — обычные TSClang-функции, не строки с кодом.
Comptime-значения (имя метода, аргументы фабрики) захватываются замыканием
и интерполируются при кодогенерации.

Декоратор, возвращающий `void` — корректен: означает "без изменений".

**Правило именования:**
- Именованный декоратор → `decorator function`
- Анонимный (возвращаемый из фабрики) → обычная стрелка, компилятор выводит по контексту

```ts
// Именованный метод-декоратор
decorator function log(cls: ClassDesc, key: string, desc: MethodDesc): MethodDesc {
  desc.before((ctx) => {
    console.log(`[${key}] called`, ctx.args);
  });
  desc.after((ctx) => {
    console.log(`[${key}] done`, ctx.result);
  });
  return desc;
}

// Фабрика — внешняя помечена, внутренняя стрелка выводится по контексту
decorator function minLength(min: number) {
  return (cls: ClassDesc, key: string, desc: PropDesc): void => {
    desc.addValidation((value) => {
      if (value.length < min)
        throw new RangeError(`${key} must be >= ${min} chars`);
    });
  };
}

// Параметр-декоратор
decorator function isUUID(cls: ClassDesc, key: string, param: ParamDesc): void {
  param.addCheck((value) => {
    if (!UUID_REGEX.test(value))
      throw new TypeError(`${param.name} must be a valid UUID`);
  });
}
```

---

## Модель выполнения

`decorator function` выполняется **исключительно в compile time**:
- Не компилируется в C, не попадает во flash, нулевой рантайм-оверхед
- Каждый декоратор инлайнит свой код на каждое применение — учитывай на flash-ограниченных платформах
- Бесконечный цикл → компилятор прерывает по лимиту итераций
- `throw` внутри декоратора → compile-time ошибка с указанным сообщением
- `decorator function` может вызывать обычные функции; runtime-операции → ошибка компилятора
- Circular dependency → если декоратор A при выполнении вызывает декоратор B,
который вызывает A — компилятор обнаруживает цикл и выдаёт ошибку компиляции

```ts
// throw для валидации применения:
decorator function requiresAsync(cls: ClassDesc, key: string, desc: MethodDesc): MethodDesc {
  if (!desc.isAsync)
    throw new Error(`@requiresAsync can only be applied to async methods`);
  return desc;
}
```

### Захват переменных в `before()` / `after()`

Callback, передаваемый в `before()` / `after()`, — это **шаблон кода**, который
инлайнится в тело метода. Это не обычное замыкание.

**Правило:** из внешней области можно захватить только comptime-значения.
Рантайм-объекты захватывать нельзя — ошибка компилятора.

```ts
decorator function log(cls: ClassDesc, key: string, desc: MethodDesc): MethodDesc {
  const tag = `[${key}]`;       // ✓ comptime-строка
  const logger = new Logger();  // ✗ рантайм-объект

  desc.before((ctx) => {
    console.log(tag, ctx.args); // ✓ tag — comptime, console.log — глобальная функция
    logger.log(ctx.args);       // ✗ error: cannot capture runtime value 'logger'
  });                           //          in desc.before() — only comptime values allowed
  return desc;
}
```

Можно захватить: comptime-значения (`key`, `cls.name`, аргументы фабрики),
глобальные функции и константы (`console.log`, регулярные выражения).

Ошибка захвата указывает на реализацию декоратора (не на место применения), потому что
проблема в самом декораторе.

Кейс мемоизации — решается через `cls.addField()` без захвата рантайм-объекта:

```ts
decorator function memoize(cls: ClassDesc, key: string, desc: MethodDesc): MethodDesc {
  const cacheName = `_cache_${key}`;           // comptime-строка
  cls.addField(cacheName, 'Map<string, any>'); // добавляет поле в класс

  desc.before((ctx) => {
    const hit = ctx.self.field<Map<string, any>>(cacheName).get(JSON.stringify(ctx.args));
    if (hit !== undefined) return hit;
  });
  desc.after((ctx) => {
    ctx.self.field<Map<string, any>>(cacheName).set(JSON.stringify(ctx.args), ctx.result);
  });
  return desc;
}
```

---

## Порядок применения

**Пользовательские декораторы** — вычисляются сверху вниз, применяются снизу вверх:

```ts
@A   // вычислен первым, применён вторым
@B   // вычислен вторым, применён первым
method() {}
// результат: A(B(method))
```

Для фабрик: `@A(1) @B(2)` → сначала вычисляются `A(1)` и `B(2)`, затем применяются `B`, потом `A`.

**Встроенные декораторы** (`@static`, `@readonly`) — всегда обрабатываются в последней фазе,
независимо от позиции. Неверная семантическая позиция — ошибка компилятора:

```ts
// Эквивалентно:
@log @static async function fetchData() { ... }
@static @log async function fetchData() { ... }

class Foo {
  @readonly          // error: @readonly can only be applied to properties
  greet(): void { ... }
}
```

Неверная семантическая позиция встроенного декоратора — **ошибка компилятора**:

```ts
class Foo {
  @readonly          // error: @readonly can only be applied to properties
  greet(): void { ... }
}

function foo(@static id: string) { ... }  // error: @static cannot be applied to parameters
```

---

## Встроенные comptime-типы

Доступны везде без импорта. Существуют только в compile time, в рантайме не представлены:

`ClassDesc`, `MethodDesc`, `PropDesc`, `ParamDesc`, `MetaStore`, `MethodCtx`,
`FunctionDesc`, `FunctionCtx`, `SelfRef`

`ClassType` — глобальный рантайм-тип (конструктор класса):

```ts
type ClassType<T = any> = new (...args: any[]) => T;
```

---

## Дескрипторный API

> **Статус реализации:** из всего API ниже реализованы только `MethodDesc.before()` / `MethodDesc.after()`,
> `FunctionDesc.before()` / `FunctionDesc.after()`, и ограниченный `target._field = <literal>` для добавления
> `bool`/`int32_t` полей в класс. Остальное помечено `[NOT YET IMPLEMENTED]`.

### MethodDesc

`MethodDesc` — generic по типам параметров и возвращаемому значению метода.
Компилятор инстанциирует его с конкретными типами при применении декоратора.
Generics в декораторе опциональны: без них `ctx.args: any[]`, с ними — полная типизация.

```ts
interface MethodCtx<Params extends any[] = any[], Return = any> {
  self:   SelfRef;  // [NOT YET IMPLEMENTED] доступ к полям экземпляра
  args:   Params;   // [NOT YET IMPLEMENTED]
  result: Return;   // [NOT YET IMPLEMENTED] только в after()
}

interface MethodDesc<Params extends any[] = any[], Return = any> {
  params:     ParamDesc[];                    // [NOT YET IMPLEMENTED]
  returnType: string;                         // [NOT YET IMPLEMENTED]
  isAsync:    boolean;                        // [NOT YET IMPLEMENTED]

  before(fn: (ctx: MethodCtx<Params, Return>) => void): void;
  after(fn: (ctx: MethodCtx<Params, Return>) => void): void;

  meta: MetaStore;  // [NOT YET IMPLEMENTED]
}
```

Пример — декоратор без generics (простой случай):

```ts
// ctx.args: any[] — достаточно для @log, @timing и подобных
decorator function log(cls: ClassDesc, key: string, desc: MethodDesc): MethodDesc {
  desc.before((ctx) => { console.log(`[${key}] called`, ctx.args); });
  desc.after((ctx) => { console.log(`[${key}] done`, ctx.result); });
  return desc;
}
```

Пример — декоратор с generics (строгая типизация):

```ts
// ctx.args: P — компилятор выводит P и R из конкретного метода
decorator function validate<P extends any[], R>(
  cls: ClassDesc,
  key: string,
  desc: MethodDesc<P, R>
): MethodDesc<P, R> {
  desc.before((ctx) => {
    for (const arg of ctx.args) {  // ctx.args типизирован как P
      if (arg == null) throw new TypeError(`${key}: null argument`);
    }
  });
  return desc;
}
```

### PropDesc *[NOT YET IMPLEMENTED]*

```ts
interface PropDesc {
  name: string;
  type: string;

  addValidation<T = unknown>(fn: (value: T) => void): void;
  // T выводится из типа свойства при применении декоратора; превращает поле в accessor
  // Несколько addValidation() на одном свойстве — все добавляются в setter-цепочку,
  // порядок выполнения снизу вверх (как порядок применения декораторов)
  makeAccessor<T = unknown>(get: () => T, set: (v: T) => void): void;

  meta: MetaStore;
}
```

### ParamDesc *[NOT YET IMPLEMENTED]*

```ts
interface ParamDesc {
  name:  string;
  type:  string;
  index: number;

  addTransform<T = unknown>(fn: (value: T) => T): void;  // T выводится из типа параметра при применении
  addCheck<T = unknown>(fn: (value: T) => void): void;
}
```

### FunctionDesc

Для standalone-функций вне классов. Компилятор определяет применимость
декоратора по сигнатуре: принимает `FunctionDesc` → только для standalone-функций.

```ts
interface FunctionCtx<Params extends any[] = any[], Return = any> {
  args:   Params;   // [NOT YET IMPLEMENTED]
  result: Return;   // [NOT YET IMPLEMENTED]
}

interface FunctionDesc<Params extends any[] = any[], Return = any> {
  name:       string;         // [NOT YET IMPLEMENTED]
  params:     ParamDesc[];    // [NOT YET IMPLEMENTED]
  returnType: string;         // [NOT YET IMPLEMENTED]
  isAsync:    boolean;        // [NOT YET IMPLEMENTED]

  before(fn: (ctx: FunctionCtx<Params, Return>) => void): void;
  after(fn: (ctx: FunctionCtx<Params, Return>) => void): void;

  meta: MetaStore;  // [NOT YET IMPLEMENTED]
}
```

Один декоратор для обоих случаев — через перегрузку:

```ts
decorator function log(cls: ClassDesc, key: string, desc: MethodDesc): MethodDesc;
decorator function log(desc: FunctionDesc): FunctionDesc;
```

### ClassDesc

```ts
interface FieldOptions {
  readonly?:   boolean;
  static?:     boolean;
  visibility?: 'public' | 'protected' | 'private';
  init?:       any;
}

interface ClassDesc {
  name:            string;                  // [NOT YET IMPLEMENTED]
  baseClass:       string | null;           // [NOT YET IMPLEMENTED]
  interfaces:      string[];                // [NOT YET IMPLEMENTED]
  instanceMethods: string[];                // [NOT YET IMPLEMENTED]
  staticMethods:   string[];                // [NOT YET IMPLEMENTED]
  constructor:     MethodDesc | null;       // [NOT YET IMPLEMENTED]

  implements(name: string): boolean;        // [NOT YET IMPLEMENTED]
  method(key: string): MethodDesc;          // [NOT YET IMPLEMENTED]
  addField(name: string, type: string, options?: FieldOptions): void;
  // Частично реализовано: только target._field = <boolean|int literal>
  // Полная версия с произвольными типами и FieldOptions — [NOT YET IMPLEMENTED]
  // Коллизия имён → ошибка компилятора
  addMethod(name: string, impl: (...args: any[]) => any): void;  // [NOT YET IMPLEMENTED]
  // Коллизия имён → ошибка компилятора

  meta: MetaStore;  // [NOT YET IMPLEMENTED]
}
```

Методы добавленные через `addMethod()` — полноправные методы класса,
могут выполнять требования интерфейсов. Декораторы применяются в препассе до type-check,
поэтому добавленные методы видны type-checker'у наравне с явно объявленными.

**Порядок видимости:** метод виден только декораторам, выполняемым позже (выше по позиции).
Это явное поведение, не баг:

```ts
@logAllMethods  // выполняется вторым — видит helper()  ✓
@addHelper      // выполняется первым — добавляет helper()
class Foo {}

@addHelper      // выполняется вторым
@logAllMethods  // выполняется первым — не видит helper()  ожидаемо
class Bar {}
```

**Декораторы на добавленных методах не поддерживаются.**
Если нужен декорированный метод — объявляй его в классе явно:

```ts
// Нельзя:
cls.addMethod('helper', `@log (x: number): number => x * 2`);

// Правильно:
class Foo {
  @log
  helper(x: number): number { return x * 2; }
}
```

**Сообщения об ошибках:**
- Ошибка в теле добавленного метода → указывает на `cls.addMethod()` в декораторе
- Добавленный метод не соответствует интерфейсу → указывает на `implements` +
  примечание: "метод добавлен декоратором `@addSerializer` (файл:строка)"

**Инкрементальная компиляция:** не является отдельной проблемой — декоратор всегда
импортируется, импорт создаёт зависимость в графе компилятора автоматически.

### SelfRef *[NOT YET IMPLEMENTED]*

```ts
interface SelfRef {
  field<T>(name: string): T;
  // name — comptime-строка → self->field_name в C
  // runtime-строка → ошибка компилятора
}
```

### MetaStore *[NOT YET IMPLEMENTED]*

```ts
interface MetaStore {
  set<T = any>(key: string, value: T): void;  // значения: примитивы, plain objects, массивы
  get<T = any>(key: string): T | undefined;
  has(key: string): boolean;
}
```

`MetaStore` существует только в compile time. В рантайме недоступна.
Если два декоратора пишут `meta.set` с одним ключом на одном таргете — побеждает тот, что выполнился позже (выше по порядку).

---

## Comptime-метаданные

`meta` — языковой примитив для хранения произвольных данных на дескрипторах в compile time.
Как фреймворк использует эти данные — его дело.

**Правила:**
- `meta.set` / `meta.get` доступны в любом `decorator function` и comptime-контексте
- Метаданные существуют только в compile time — в рантайме недоступны
- Типобезопасность через generic: `meta.set<RouteInfo>('route', {...})`

**Пример — пометить метод маршрутом (иллюстрация, не реализация фреймворка):**

```ts
// Определение в библиотеке
export interface RouteInfo { method: string; path: string; }

export decorator function Get(path: string) {
  return (cls: ClassDesc, key: string, desc: MethodDesc): void => {
    desc.meta.set<RouteInfo>('route', { method: 'GET', path });
  };
}

// Использование
class UsersController {
  @Get('/users/:id')
  getUser(id: string): User { ... }
}
```

Что фреймворк делает с этими метаданными — вне спеки языка.

---

## Декораторы на async-методах

`before()` и `after()` работают с **логическим lifecycle**:
- `before()` → выполняется при первом вызове (`STATE_INIT`)
- `after()` → выполняется при завершении (`STATE_DONE`)

`before()` и `after()` образуют единый инлайн-блок — переменные из `before()` видны в `after()`.
Через границу `await` компилятор продвигает их в SM struct автоматически:

```ts
// Это работает на async-методах без изменений
decorator function timing(cls: ClassDesc, key: string, desc: MethodDesc): MethodDesc {
  desc.before((_ctx) => {
    const start = performance.now();  // продвигается в SM struct автоматически
  });
  desc.after((_ctx) => {
    console.log(`[${key}] took ${performance.now() - start}ms`);
  });
  return desc;
}
```

---

## Дженерики и декораторы

Когда декоратор применяется к методу дженерик-класса, `desc.returnType` содержит
строковое имя параметра типа (`"T"`), не конкретный тип. Параметр типа не привязан.

Декораторы, не зависящие от конкретных типов (`@log`, `@timing`, `@guard`),
работают с дженерик-классами без изменений.

Декораторы, зависящие от конкретного типа, используют **generic-ограничение на декораторе** —
компилятор сам не даст применить его к несовместимому типу:

```ts
decorator function validatePositive<P extends any[], R extends number>(
  cls: ClassDesc, key: string, desc: MethodDesc<P, R>
): MethodDesc<P, R> {
  desc.after((ctx) => {
    if (ctx.result < 0) throw new RangeError(`${key} must return positive value`);
  });
  return desc;
}

class Container<T> {
  @validatePositive   // error: R=T does not satisfy constraint 'number'
  get(): T { ... }
}

class Counter {
  @validatePositive   // OK — R=number satisfies 'number'
  get(): number { ... }
}
```

`desc.returnType: string` — для сообщений об ошибках и кодогенерации. Структурное сравнение типов через generic-ограничения, не через инспекцию строки.

---

## Доступ к параметрам метода

Метод-декоратор работает с методом в целом, параметр-декоратор — с конкретным параметром.
Смешивать не нужно.

| Декоратор | Доступ |
|-----------|--------|
| Метод (`@log`, `@guard`) | `ctx.args` — все аргументы; `ctx.result` — результат |
| Параметр (`@isUUID`, `@minLength`) | `param.addCheck` / `param.addTransform` — знает свой параметр напрямую |

---

## Декоратор и платформа

Декоратор не знает целевую платформу заранее — и не должен.

Decorator-generated код подчиняется тем же платформенным ограничениям, что и любой другой код.
Ошибка указывает на **место применения декоратора**, не на его реализацию:

```
controllers/user.tsc:12 — @log requires console.log,
                          unavailable on platform "avr"
```

`addField()` с heap-типом на `allocator: "none"` — двойная ошибка:
на `addField()` в декораторе + примечание на месте применения.

---

## Экспорт и импорт

Декораторы экспортируются и импортируются как обычные функции:

```ts
// decorators.tsc
export decorator function log(...) { ... }
export decorator function minLength(min: number) { ... }

// user.tsc
import { log, minLength } from './decorators';

class User {
  @log
  @minLength(3)
  name: string;
}
```

---

## Паттерны

| Паттерн | Реализация |
|---------|-----------|
| Guard | `before()` + условие |
| Interceptor | `before()` + `after()` |
| Pipe / Validator | параметр-декоратор + `addCheck` / `addTransform` |
| Middleware | класс-декоратор, применяет `before()` ко всем методам |

---

## Встроенные декораторы

TSClang имеет набор **встроенных декораторов**, которые всегда обрабатываются компилятором (до пользовательских декораторов). Они не требуют импорта и доступны глобально.

### Индекс по контексту применения

| Декоратор | Применяется к | Описание | Полная спецификация |
|-----------|---------------|----------|---------------------|
| `@static` | `let` / `const` (global) | Мутабельное глобальное состояние в BSS | [04-borrow.md](../04-ownership/04-borrow.md) |
| `@static` | `function` | `static` функция в C (видимость ограничена TU) | [06-functions.md](../06-functions/06-functions.md#static-function--статическая-функция) |
| `@static` | `async function` | State machine в BSS (cooperative scheduler) | [10-async.md](../10-async/10-async.md) |
| `@static` | `function*` (sync gen) | Один экземпляр генератора в BSS | [10-async.md](../10-async/10-async.md#static-function--единственный-экземпляр-генератора) |
| `@static` | `async function*` (async gen) | Async генератор в BSS (cooperative scheduler) | [10-async.md](../10-async/10-async.md#static-async-function--async-генератор-в-bss-cooperative-scheduler) |
| `@readonly` | `class field` | Поле неизменяемо после конструктора (`const` квалификатор). На method — error | [07-classes-ownership.md](../07-classes/ownership/07-classes-ownership.md#readonly-class-field) |
| `@struct` | `class` | Value-type class (inline, no vtable, no methods — все платформы) | [07-classes-ownership.md](../07-classes/07-classes-ownership.md#struct--value-type-class) |
| `@pool(N)` | `class` | Статический пул из N слотов в BSS (N ≤ 64), pointer type `T *` | [07-classes-ownership.md](../07-classes/07-classes-ownership.md#pooln--статический-пул-объектов) |
| `@heap` | `class` | Heap-аллокация через `malloc`/`free`, pointer type `Foo *` | [07-classes-ownership.md](../07-classes/07-classes-ownership.md#heap--heap-аллокация-классов) |
| `@alloc(strategy, size?, name?)` | `class` | Универсальная форма оси аллокации: `≡ @heap` / `≡ @pool(N)` / `≡ @arena(name)` (named-args) | [07-classes-ownership.md](../07-classes/07-classes-ownership.md#allocstrategy-size-name--универсальная-форма-аллокации) |
| `@arena(name)` | `class` | Bump-аллокация из именованной арены: деструктор всегда, блок никогда (#399 stage 3) | [07-classes-ownership.md](../07-classes/07-classes-ownership.md#arena-name--арена-399-stage-3) |
| `@packed` | `class` | Compact struct layout — `__attribute__((packed))` | [07-packed-align.md](../07-classes/07-packed-align.md) |
| `@align(N)` | `class` | Выравнивание struct — `__attribute__((aligned(N)))`, N = степень 2 | [07-packed-align.md](../07-classes/07-packed-align.md) |
| `@platform` | `function`, `method` | Условная компиляция по платформе | [13-build.md](../13-build/13-build.md) |
| `@isr` | `function` | Обработчик прерывания (embedded only) | [11-concurrency.md](../11-concurrency/11-concurrency.md) |
| `@stack(name, N)` | `function` | Статический стек для async-рекурсии (с макросами из `std/stack`) | [10-async.md](../10-async/10-async.md) |

### Принципы

1. **Всегда обрабатываются в последней фазе** — после пользовательских декораторов, до type checker
2. **Не требуют импорта** — доступны глобально, нельзя переопределить
3. **Контекстно-зависимы** — `@static` имеет разную семантику для let, function, async function, generator. См. таблицу выше
4. **Комбинируются** — `@static async function*`, `@struct @packed class`. Взаимоисключающие пары — ошибка E412: `@packed`+`@align`, `@heap`+`@pool`, `@heap`+`@struct`, `@pool`+`@struct`, `@arena`+`@heap`/`@pool`/`@struct`, `@alloc`+любой сахар оси аллокации (`@alloc` сам и есть эта ось)

### Конвенция именования

Имена встроенных декораторов — **плоские идентификаторы** (`@struct`, `@pool(N)`, `@isr`), без пространств имён вида `@embedded.*`:

- П2: в TypeScript декоратор — плоское имя; точечная форма `@a.b` в TS — это expression (обращение к свойству), а не namespace.
- Платформенная специфичность живёт в самом имени: `@isr` — прерывания (embedded), `@stack(name, N)` — BSS-стек для рекурсивных async.
- No-heap — не декоратор: запрет heap задаётся в профиле платформы (`allocator: "static"`, см. [13-build.md](../13-build/13-build.md)).
- `@inline` и `@signal` — спроектированы, но *[NOT YET IMPLEMENTED]* ([06-functions.md](../06-functions/06-functions.md), [11-concurrency.md](../11-concurrency/11-concurrency.md)).

⚠️ Неизвестные декораторы компилятор пока **молча игнорирует** — `@embedded.noHeap`, `@signal` или опечатка в имени компилируются без предупреждения, декоратор просто отбрасывается (#233).

---

## Фазы компилятора

Декораторы применяются строго между парсингом и проверкой типов.
См. [16-compiler.md](../16-tooling/16-compiler.md) — фаза "Decorator pass".

---

## Модель кодогенерации

### Цепочка wrapper-функций

Каждый декоратор генерирует отдельный C-wrapper вокруг тела метода.
Несколько декораторов образуют цепочку вызовов — каждый уровень оборачивает предыдущий.

**Гарантия:** `after()` выполняется при любом выходе из метода — включая ранние `return`
из внутренних декораторов. Внешний декоратор всегда оборачивает всё.

**Оверхед:** N декораторов = N стек-фреймов. На embedded это осознанный выбор разработчика.
Компилятор не меняет семантику ради экономии памяти.

**Порядок:** декораторы применяются снизу вверх → внутренний wrapper генерируется первым,
внешний оборачивает его.

```ts
@timing   // внешний
@guard    // средний
@log      // внутренний
greet(name: string): string { ... }
```

```c
// Внутренний: @log
static char* MyService_greet__log(MyService* self, const char* name) {
    tsc_out_str("[greet] called\n");
    char* _r = MyService_greet__body(self, name);
    tsc_out_str("[greet] done\n");
    return _r;
}

// Средний: @guard
static char* MyService_greet__guard(MyService* self, const char* name) {
    if (!authorized()) return NULL;  // ранний выход — @log не вызовется
    return MyService_greet__log(self, name);
}

// Внешний: @timing — выполняется всегда независимо от guard
char* MyService_greet(MyService* self, const char* name) {
    double _start = tsc_performance_now();
    char* _r = MyService_greet__guard(self, name);
    tsc_out_str("[greet] took ");
    tsc_out_f64((double)(tsc_performance_now() - _start));
    tsc_out_str("ms\n");
    return _r;
}

// Оригинальное тело — вынесено в отдельную функцию
static char* MyService_greet__body(MyService* self, const char* name) {
    return tsc_sprintf("Hello %s", name);
}
```

### Именование функций

| Функция | Паттерн |
|---------|---------|
| Оригинальное тело | `ClassName_method__body` |
| Wrapper декоратора | `ClassName_method__decoratorName` |
| Публичная точка входа | `ClassName_method` (последний wrapper) |

### Компиляция `ctx.self.field<T>(name)`

`ctx.self.field<T>(name)` — доступ к полю экземпляра по comptime-строке.
Компилятор разрешает имя при компиляции и генерирует прямой C-доступ к полю.

```ts
ctx.self.field<Map<string, any>>('_cache_greet')
// → self->_cache_greet
```

**Правила:**

| Ситуация | Результат |
|----------|-----------|
| `name` — comptime-строка, поле существует, тип совпадает | `self->field_name` |
| `name` — comptime-строка, поле не существует | ошибка: unknown field '_cache_greet' |
| `name` — comptime-строка, тип `T` не совпадает | ошибка: field '_cache_greet' has type X, expected T |
| `name` — runtime-строка | ошибка: field name must be a compile-time string |

Поле должно быть объявлено в классе или добавлено через `cls.addField()` до обращения.

---

## C-вывод

### `@log` на обычном методе

```ts
class MyService {
  @log
  greet(name: string): string {
    return `Hello ${name}`;
  }
}
```

```c
char* MyService_greet(MyService* self, const char* name) {
    tsc_out_str("[greet] called\n");

    char* _result = tsc_sprintf("Hello %s", name);

    tsc_out_str("[greet] done\n");
    return _result;
}
```

### `@timing` на async-методе

```ts
class DataService {
  @timing
  async fetchData(url: string): Promise<string> {
    const res = await fetch(url);
    return res.text();
  }
}
```

```c
typedef struct {
    int      state;
    double   start;    // <-- продвинуто в SM struct компилятором
    TscFetch fetch_op;
    char*    result;
} DataService_fetchData_SM;

int DataService_fetchData_tick(DataService_fetchData_SM* sm, const char* url) {
    switch (sm->state) {
        case 0:  // STATE_INIT — before()
            sm->start = tsc_performance_now();
            tsc_fetch_start(&sm->fetch_op, url);
            sm->state = 1;
            return TSC_PENDING;
        case 1:  // STATE_AWAIT
            sm->result = tsc_fetch_text(&sm->fetch_op);
            sm->state = 2;
            // fall through
        case 2:  // STATE_DONE — after()
            tsc_out_str("[fetchData] took ");
            tsc_out_f64((double)(tsc_performance_now() - sm->start));
            tsc_out_str("ms\n");
            return TSC_DONE;
    }
}
```

### `@minLength(3)` на свойстве

```ts
class User {
  @minLength(3)
  name: string;
}
```

```c
void User_set_name(User* self, const char* value) {
    if (strlen(value) < 3)
        tsc_throw_range("name must be >= 3 chars");
    self->name = value;
}

const char* User_get_name(User* self) {
    return self->name;
}
```

---

## PropertyDescriptor-стиль: детали реализации

Компилятор поддерживает два стиля записи декораторов для методов:

### 1. TSClang descriptor style (`desc.before` / `desc.after`)

Реализовано. Декоратор вызывает `desc.before(...)` и/или `desc.after(...)` с lambda-выражениями, компилятор разворачивает их в обёртку.

### 2. TypeScript PropertyDescriptor style (`desc.value = function`)

**Внутренняя деталь компилятора** — работает на уровне кодогенерации, но не экспортирует типизированный `PropDesc` API.

Поддерживаемый паттерн:

```ts
function log(cls: any, key: string, desc: any) {
  const orig = desc.value;
  desc.value = function(...args: any[]) {
    console.log(`call ${key}`);
    const r = orig.apply(this, args);
    console.log(`done ${key}`);
    return r;
  };
}
```

Компилятор распознаёт `desc.value = function(...) { ... orig.apply(...) ... }` и разбивает тело на before/after относительно вызова `orig.apply`. Поддерживаются:

- `orig.apply(this, args)` — прямой вызов
- `const r = orig.apply(this, args)` — с сохранением результата
- `return orig.apply(this, args)` — с немедленным возвратом
- `orig.apply` внутри вложенных конструкций (if/else и т.д.) — deep substitution

Ограничения (на уровне компилятора):

- Фабричные параметры (capture) работают через подстановку литералов
- Параметр `method` (2-й аргумент декоратора) подставляется как имя метода
- Нельзя обратиться к `desc` как к объекту в runtime — это compile-time конструкт

Полный `PropDesc` interface (`addValidation`, `makeAccessor`, `meta`) описан выше в разделе *[NOT YET IMPLEMENTED]*.
