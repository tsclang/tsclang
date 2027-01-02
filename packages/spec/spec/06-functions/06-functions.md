## Функции

> Spec status: unverified · #205

- Ключевое слово: `function`
  ```typescript
  function add(a: i32, b: i32): i32 {
    return a + b;
  }
  ```
- **Стрелочные функции** — сокращённый синтаксис, тип выводится:
  ```typescript
  const add = (a: i32, b: i32): i32 => a + b; // expression body
  const add = (a: i32, b: i32): i32 => {
    return a + b;
  }; // block body
  ```
- **Анонимные функции** — `function` без имени, присваивается переменной или передаётся аргументом:

  ```typescript
  const add = function (a: i32, b: i32): i32 {
    return a + b;
  };

  array.sort(function (a: i32, b: i32): i32 {
    return a - b;
  });
  ```

- **IIFE** — немедленный вызов функции:
  ```typescript
  // стрелочная функция
  ((a: i32, b: i32) => a + b)(1, 2); // => 3

  // блочное тело
  ((a: i32, b: i32): i32 => {
    return a + b;
  })(1, 2); // => 3

  // анонимная функция
  (function (a: i32, b: i32): i32 {
    return a + b;
  })(1, 2); // => 3
  ```
- **Async функции** — возвращают `Promise<T>`, могут содержать `await`:
  ```typescript
  async function fetchUser(id: i32): Promise<User> throws NetworkError {
      return await http.get(`/users/${id}`)
  }
  ```
- **Async стрелочные функции** — тип выводится как `async () => Promise<T>`:
  ```typescript
  const fetchUser = async (id: i32): Promise<User> => await http.get(`/users/${id}`)

  // без явной аннотации
  const fn = async () => await fetchData()               // () => Promise<Data>
  arr.map(async item => await process(item))             // (item: T) => Promise<U>

  // async IIFE
  const result = await (async () => {
      const data = await fetchData()
      return data.value
  })()
  ```
  Async лямбда везде где допустима обычная лямбда — в `map`, `filter`, `Promise.all` и т.д.

## Hoisting и порядок объявлений

Компилятор pre-scan'ом объявляет прямых детей скоупа (top-level, тело функции, тело метода) до обхода операторов; какие объявления становятся видимы выше своей строки — списки ниже.

**Хойстятся** (видны во всём блоке, начиная с его начала):

- `function` и overload-наборы (`function f`, `function f(x: i32)`, …)
- `class`, `enum`
- `declare const` / `declare function` (ambient)
- импорты (`import`, `export … from`)
- `var` — полная TS-семантика (#471): имя привязывается к ближайшему function/module-скоупу (переобъявления во вложенных блоках легальны — все ссылаются на один биндинг, значение последнего выполнения), скалярная переменная pre-decl'ится zero-init в начале функции/модуля, каждая строка-объявление демотируется в присваивание. Чтение до строки объявления видит zero-value (`0`), TDZ для `var` нет

```typescript
console.log(add(1, 2));   // 3 — функция объявлена ниже по тексту
function add(a: i32, b: i32): i32 { return a + b; }

console.log(y);  // 0 — var hoisted: имя видно выше объявления, zero-init
var y = 1;       // демотировано в присваивание `y = 1;`
```

**Границы var-hoisting** — если hoisting требуется (есть использование вне C-безопасного порядка), но не поддерживается, компиляция падает с `error[E430]`, а не молча эмитит невалидный C:

- не-скалярный `var` (string, массивы, классы, указатели) — им нужен owned-storage, hoisting требует вынести владение на function-скоуп
- `var`, привязанный `for-of`/`for-in`, с использованием вне цикла
- hoisting-требующий `var`, захваченный телом вложенной функции/замыкания/`spawn`-блока (их сканы — future work)
- `volatile`-переменные

`for (var i = 0; …)`-инициализация: чтение `i` **до** строки цикла остаётся `error[E122]` (граница стадий эмиссии for-init), чтение **после** цикла легально — биндинг function-скоупный.

**Не хойстятся** — `let`/`const` сохраняют TDZ: прямое чтение до строки объявления — `error[E122]` (см. [02-variables.md](../02-syntax/02-variables.md)). Отложенное чтение из вложенной функции легально: исполнение происходит после инициализации; вызов до строки объявления видит zero-value у промотированных констант. Top-level `var`-циклы: единый static-global биндинг, все замыкания видят последнее значение ([06-closures.md](./06-closures.md)).

```typescript
console.log(x);  // error[E122]: TDZ — 'x' используется до объявления
let x = 1;
```

Дивергенция с TypeScript: TS не ограничивает типы hoisting'уемых `var` (объекты хойстятся как `undefined`) — TSClang требует, чтобы hoisting-требующий `var` был скаляром, иначе `error[E430]` (ownership-модель: owned-storage не переносится на function-скоуп без явного владения).

### Порядок эмиссии C

Пользователь пишет в любом порядке — компилятор сам располагает определения:

- **Прямой порядок сохраняется**: если определения идут в порядке зависимостей, C-вывод байт-в-байт совпадает со старым поведением (определения в исходном порядке).
- **Прямой вызов «тянет» определение**: вызов функции, объявленной ниже, emit'ит её C-определение перед вызывающим (lazy pull). Отдельной секции forward-прототипов для всех функций нет.
- **Циклический вызов** (взаимная рекурсия `isEven`/`isOdd`, overload-набор): переупорядочивание не помогает — в точке циклического вызова emit'ится единичный forward-прототип (idempotent, ровно один на функцию):

```c
bool isEven_f64(double n);

bool isOdd_f64(double n) {
    if (n == 0) { return false; }
    return isEven_f64(n - 1);
}

bool isEven_f64(double n) {
    if (n == 0) { return true; }
    return isOdd_f64(n - 1);
}
```

  Саморекурсия прототипа не получает — заголовок собственного определения уже объявляет имя.

### Задокументированные дивергенции TDZ (раннее чтение глобала)

Top-level `let`/`const` с константным инициализатором промотируются в C-глобали и **инициализируются на этапе компиляции** — чтение до строки объявления (например, из функции, вызванной раньше) возвращает значение, тогда как TypeScript бросил бы `ReferenceError`:

```typescript
function early(): i32 { return shared; }
console.log(early());  // TSClang: 42; TypeScript: ReferenceError (TDZ)
const shared = 42;
```

Если инициализатор **не константен** (`let late = initLate()`), присваивание выполняется по порядку исполнения, а раннее чтение видит zero-init значение (`0`), а не ошибку:

```typescript
function initLate(): i32 { return 41; }
function early(): i32 { return late; }
console.log(early());  // 0 — присваивание ещё не выполнилось
let late = initLate();
console.log(late);     // 41
```

#### Split-init: что считается «неконстантным» (#352, #365)

C требует константных инициализаторов для static storage, поэтому неконстантный инициализатор эмитится парой «zero-init декларация + runtime-присваивание в позиции объявления». Неконстантным считается инициализатор, содержащий:

- вызов функции (в т.ч. `String(...)`/concat/format — runtime `tsc_string_*`);
- `new` runtime-API (`Channel`, `Signal`, `Map`, `Arc`, …) — create-вызовы;
- `new` юзер-класса с конструктором (`X_new(...)`), throws-класса или с runtime-дефолтами полей (concat, вызовы);
- `new` `@heap`-класса (#368) — это `tsc_malloc` + temp-последовательность по определению;
- `new Atomic<T>(x)`/`new Error(x)` с не-литеральным аргументом.

Константными остаются: литералы, `new` ctor-less юзер-класса с C-константными дефолтами полей (`static Point p = { .x = 1 };`), `new Atomic(5)`, и `new Channel<T>(n)` при `allocator: "static"` — BSS-ring с константным инициализатором (#330).

Тип zero-init декларации при отсутствии аннотации **выводится из инициализатора** (возвращаемый тип вызова, тип `new`-обёртки `Channel_i32`/`Signal_i32`/`Atomic_i32`/имя класса) — это касается и вызовов ещё не скомпилированных функций: тип берётся из AST-декларации, без преждевременного эмитта тела. Присваивание брейсед-литералов оборачивается compound literal: `ch = (Channel_i32){ ._inner = tsc_channel_create_i32(4) };`. `const`-квалификатор у split-init переменной подавляется: storage дозаписывается после декларации.

`new @heap`-класса (#368): переменная получает тип-указатель (`Node *`), zero-init декларация — `= NULL`, а runtime-присваивание — это temp-последовательность в позиции объявления: `Node *_heap_0 = (Node *)tsc_malloc(sizeof(Node)); *_heap_0 = (Node){ .value = 1 }; n = _heap_0;` (или `*_heap_0 = Node_new(args);` при конструкторе). Temp `_heap_N` — локаль init-скоупа, не static. Раннее чтение до init-позиции видит `NULL` — разыменование в этот момент крашится так же, как в C; у value-типов раннее чтение видит zero-value. `@pool`-аллокация на top level отвергается E415 (нет throws/try-контекста).

Обе дивергенции — осознанный компромисс безheap-модели (глобаль в C не может «не существовать»); strict-диагностика раннего чтения — в roadmap (#295).

## Модификаторы функций

Модификатора параметра `mut` **не существует** — `function f(mut x: i32)` это ошибка парсера: `"mut" parameter modifier is not supported; use "x: Mut<T>" instead`. Мутабельный borrow параметра — только через generic-обёртку `Mut<T>` (см. [04-borrow](../04-ownership/04-borrow.md)).

### `@static function` — статическая функция

Декоратор `@static` на функции делает её **статической** (видимость ограничена translation unit). В C это `static <return_type> <name>(...)`.

#### Синтаксис

```typescript
@static
function helper(x: i32): i32 {
    return x * 2;
}
```

#### C-вывод

```c
static int32_t helper(int32_t x) {
    return x * 2;
}
```

#### Когда использовать

- Вспомогательные функции, которые не должны быть видны за пределами модуля
- Оптимизация компоновщика (compiler может инлайнить или удалить)
- На `allocator: "static"` для `@static async function*` — обязателен (один экземпляр генератора в BSS)

#### Связанные контексты `@static`

- `@static let/const` → [04-borrow.md](../04-ownership/04-borrow.md) (мутабельное глобальное состояние)
- `@static async function*` → [10-async.md](../10-async/10-async.md) (генератор в BSS, cooperative scheduler)
- `@static function` (этот раздел) — статическая функция в C

---

### `@inline function` — принудительный inline *[NOT YET IMPLEMENTED]*

Декоратор `@inline` на функции форсирует **static inline** — компилятор C обязан попытаться встроить тело функции в место вызова. Используется для критичных по производительности маленьких функций на embedded.

> **Статус:** не реализован. Компилятор не распознаёт `@inline` — декоратор игнорируется с warning[W015] (unknown decorator), функция компилируется как обычная; strict-правило `no-unknown-decorator` делает это ошибкой E420 (#233).

#### Синтаксис

```typescript
@inline
function setBit(reg: Mut<u8>, bit: u8): void {
    reg |= (1 << bit);
}
```

#### C-вывод

```c
static inline void setBit(uint8_t *reg, uint8_t bit) {
    *reg |= (1 << bit);
}
```

#### Когда использовать

- Маленькие функции (1-3 строки), вызываемые в hot path
- HAL-функции на embedded (set/clear бит в регистре)
- Helper-функции, где overhead вызова важнее размера кода

#### Ограничения

- **Только для функций** — не применяется к классам, методам, переменным
- **Не гарантирует inline** — `static inline` в C это рекомендация, не требование. Компилятор C может проигнорировать, если функция слишком большая
- **На desktop обычно не нужен** — компилятор C сам хорошо оптимизирует

#### Связанные декораторы

- Полный индекс встроенных декораторов: [15-decorators.md](../15-decorators/15-decorators.md#встроенные-декораторы)

---

- **Замыкания** — стрелочные функции захватывают переменные из внешнего скопа:
  ```typescript
  let multiplier = 3;
  const triple = (x: i32) => x * multiplier; // захватывает multiplier
  ```
  - Захват **по значению** для примитивов (копируется в момент создания замыкания); `T | null` где T — примитив, тоже захватывается по значению (copy), несмотря на struct-представление в C:
    ```typescript
    let x: i32 | null = 5;
    const fn = () => console.log(x);
    x = null;
    fn();  // 5 — захвачена копия на момент создания
    ```
  - Захват **по значению** (copy) для всех типов — по умолчанию. Struct copy для классов/массивов, value copy для примитивов. Для borrow-захвата — explicit capture list `[x: Ref<T>]` / `[x: Mut<T>]`
  - Явный список захвата — те же типы что везде: `T`, `Ref<T>`, `Mut<T>`, `Arc<T>`:
    ```typescript
    const fn = [data: Data]() => process(data);          // T — move (Owner)
    const fn = [data: Ref<Data>]() => data.length;       // Ref — immutable borrow
    const fn = [data: Mut<Data>]() => { data.push(1); }; // Mut — mutable borrow
    ```
  - Список захвата нужен когда компилятор не может вывести тип или нужен move
  - В C компилируется в struct с захваченными переменными + функцию принимающую этот struct

