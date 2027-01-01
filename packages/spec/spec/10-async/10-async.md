# Async/Await и генераторы

> Spec status: unverified · #205

## 1. Async/Await — стандартный способ

### Архитектура async runtime

```
TSC код (async/await)
        ↓
  компилятор TSC
        ↓
  state machines в C   ← как Rust генерирует Future
        ↓
  Runtime Interface (абстракция)
        ↓
  ┌─────────────┬──────────────┬──────────────┐
  │   libuv     │   io_uring   │  poll loop   │
  │  (desktop)  │   (Linux)    │  (embedded)  │
  └─────────────┴──────────────┴──────────────┘
```

TSC-код не знает какой runtime под капотом — работает с абстракцией. Runtime задаётся в `tsc.package.json` через поле `"runtime"`. `std/fs`, `std/net`, `std/ws` зависят от этого runtime.

Единственный event loop, один поток исполнения. `Arc<T>` и `Weak<T>` **не атомарны** — никаких накладных расходов. Narrowing через `if (x != null)` безопасен — между проверкой и использованием никакой другой код не выполняется.

```typescript
async function fetchUser(id: i32): User throws NetworkError {
    const conn = await connect("https://api.example.com");
    const data = await conn.get(`/users/${id}`);
    return User.parse(data);
}

async function main(): void {
    const user = await fetchUser(42);
    console.log(user.name);
}
```

На **embedded** `async fn` компилируется в state machine в C — без runtime, без heap:

```c
// async fn → конечный автомат
typedef struct { int32_t _state; /* захваченные переменные */ bool _done; } FetchUserTask;
void FetchUserTask_poll(FetchUserTask* t) { switch (t->_state) { ... } }
```

### State machine size и stack safety на embedded

State machine struct содержит только переменные, **живые через хотя бы один await**. Переменная, использованная до await и больше не нужная, в struct не попадает — компилятор минимизирует размер автоматически:

```typescript
async function op(): Result {
    const tmp = heavyCompute()    // tmp не переживает await → НЕ попадает в struct
    const a = await step1(tmp)    // tmp мёртв здесь
    const b = await step2(a)      // struct: { _state, a, b } — только живые
}
```

**Статический анализ worst-case async stack:**

Компилятор обходит граф async-вызовов и суммирует `sizeof` всех state machine по глубочайшему пути. Если платформа имеет `stack_size` в профиле — превышение является ошибкой компилятора:

```
error: async call stack exceeds platform limit (256 bytes)
  op: 12 bytes
  └─ step2: 8 bytes
       └─ fetchRaw: 244 bytes  ← виновник
hint: reduce live variables across await in fetchRaw
      use --report-stack to see full breakdown
```

Флаг `--report-stack` выводит полную картину без сборки:

```
tsclang build --report-stack

Async stack usage:
  main              4 B
  └─ op            12 B
       └─ step1     8 B
       └─ step2     8 B
            └─ fetchRaw  244 B  ⚠️  near limit
  Total worst-case: 276 B  ❌  exceeds stack_size: 256 B
```

Новый синтаксис не требуется — только диагностика компилятора.

### Размер и alignment state machine

**Формула:**
```
sizeof(StateMachine) = sizeof(_state) + sum(sizeof(V) for V in live_vars_across_any_await) + padding
```

где `live_vars_across_any_await` — переменные, живые хотя бы через одну точку `await` (минимизируются компилятором).

**Поле `_state`:** всегда `int32_t` (4 байта) на всех платформах. Компилятор не использует platform-specific типы для state field.

Максимальное число состояний: количество `await`-точек в функции + 2 (STATE_INIT, STATE_DONE).

**Overhead `async fn throws E`:**

`async` функция с `throws` добавляет к state machine хранение результата ошибки:

```c
// throws генерирует отдельный Result typedef
typedef struct { bool ok; union { ReturnType value; ErrorType error; }; } Result_ReturnType_ErrorType;

// State machine включает Result как поле
typedef struct {
    int32_t _state;
    Result_ReturnType_ErrorType _result;
    bool _done;
    /* живые переменные */
} AsyncThrowsTask;
```

**Union throws (`throws ErrA | ErrB`) в async (#356 п.3)** использует ту же модель, что sync (§7.7): error-арм — `_ErrUnion_<key>` с tag-enum, value-часть не меняется:

```c
typedef enum { _Err_ErrA = 0, _Err_ErrB = 1 } _ErrTag_ErrA_ErrB;
typedef struct { _ErrTag_ErrA_ErrB tag; union { ErrA _0; ErrB _1; }; } _ErrUnion_ErrA_ErrB;
typedef struct { bool ok; union { int32_t value; _ErrUnion_ErrA_ErrB error; }; } Result_i32_ErrA_ErrB;
```

**Пример расчёта (AVR):**

```typescript
async function greet(name: string): void {
    await sleep(10)                     // name: string (8 B) — живёт через await
    console.log(name)
}
// StateMachine: _state(4) + name(8) + _done(1) + _await_0(TscSleepAwaitable) + padding
```

### Borrows через await — запрещено

`Ref<T>` и `Mut<T>` не могут пережить точку `await`. Borrow checker отвергает такой код — это следствие того, что owned переменные попадают в state machine struct, а borrows нет (они не могут быть сохранены без гарантии что источник жив):

```typescript
// ❌ Ошибка: borrow жив через await
async function bad(data: Buffer): Promise<void> {
    const header = data.readHeader()  // Ref<Header> — borrow из data
    await fetchMore()                 // ← header жив через await — ошибка компилятора
    process(header)
}

// ✅ Клонировать нужные данные до await
async function ok(data: Buffer): Promise<void> {
    const header = data.readHeader().clone()  // owned копия
    await fetchMore()
    process(header)
}

// ✅ Или завершить использование borrow до await
async function ok2(data: Buffer): Promise<void> {
    const size = data.readHeader().size   // использовали и отпустили
    await fetchMore()
    data.resize(size)
}
```

Owned значения (`T`) через `await` переживать могут — захватываются в state machine struct. Только borrows запрещены.

### Promise<T>

Тип возвращаемого значения `async` функции — `Promise<T>`. Обе записи эквивалентны:

```typescript
async function fetchUser(id: i32): User { ... }           // компилятор выводит Promise<User>
async function fetchUser(id: i32): Promise<User> { ... }  // то же самое явно
```

Аннотация `Promise<T>` разворачивается до внутреннего `T` до построения Result-типа (#355 п.12): `Promise<i32> throws Err` даёт `Result_i32_Err`, и только `Promise<void> throws Err` — `Result_void_Err`. Голая `T` (без обёртки) — тот же путь: `i32 throws Err` → `Result_i32_Err`.

Создать `Promise<T>` вручную — **синхронная executor-модель** (#398 Ф3/2):
executor выполняется в момент конструкции (JS-семантика «runs synchronously»),
его стейтменты инлайнятся в точке декларации, а `resolve(v)` / `reject(e)`
компилируются в прямые присваивания готовой ready-структуры в целевую
переменную или поле state-кадра:

```typescript
async function main(): Promise<void> {
    const p = new Promise<i32>((resolve) => {
        console.log("work");   // side effect — выполняется на конструкции
        resolve(42);
    });
    const v = await p;         // eager-извлечение: v = 42, без state-слота
    console.log(v);
}
```

Генерируемый C (декларация промоутится в поле кадра):

```c
self->p = (Promise_i32){0};                                          // pending
tsc_out_str("work"); tsc_out_ch('\n');
self->p = (Promise_i32){ ._done = true, ._result = 42, ._ok = true }; // settle
int32_t v = self->p._result;                                         // await
```

Явный zero-init перед стейтментами executor'а — конструкция в цикле или
повторно полляемый шаг не должны видеть settle прошлой итерации.

- `resolve(value)` — завершает Promise успехом, передаёт значение
- `reject(error)` — завершает Promise ошибкой; сегмент ошибки выводится из
  типа первого прямого `reject(...)` (без аргумента — `TscError`) и сшивается
  в имя типа (`Promise_i32_AppError`), как у `Promise.reject<T>(e)`
- Тип `T`: явный type-аргумент (`new Promise<i32>`) либо аннотация декларации
  (`const p: Promise<i32> = new Promise((r) => ...)`) — annotation-wins при
  отсутствии type-аргумента; без обоих — E415 (тип не выводится);
  `Promise<void>` — E415 (хранимого значения нет)
- Форма — только stored-декларация (`const p = new Promise<T>(executor)`);
  выраженческая позиция (`console.log(new Promise...)`, `return new
  Promise...`) — E415: инлайн-модели нужен целевой lvalue
- Await'абельна только конструкция с доказуемо ровно одним безусловным
  `resolve` (см. «Правила await»); остальные легальны как pending-значение

**Ограничения (E415):**

- `await` или `throw` внутри executor — executor синхронен по определению;
  конструкция не может приостанавливаться
- Захват или передача параметра settle (`const fire = () => resolve(1);`,
  `foo(resolve)`) — отложенное разрешение не смоделировано; параметр легален
  только как прямой callee целого statement'а
- Отсутствие executor'а (`new Promise<i32>()`) — требуется settle-функция

**Отложенная модель (будущее):** оборачивание callback-API (`setTimeout(() =>
resolve(), ms)`, `httpGet(url, (err, data) => ...)`), условный и повторный
settle — deferred-разрешение появится с error-моделью и таймерной
интеграцией; сейчас такие формы — E415 (захват) либо не-await'абельный
pending-значение (условный settle).

### Promise.then / .catch / .finally

Методы для inline-трансформации и обработки ошибок без `await`. Полезны для коротких преобразований результата.

```typescript
// .then<U>(fn: (value: T) => U): Promise<U>
// преобразует результат успешного Promise
const upper = fetchName().then(name => name.toUpperCase())   // Promise<string>

// .catch<E>(fn: (err: E) => T): Promise<T>
// перехватывает ошибку, возвращает fallback
const safe = readFile(path).catch((e: IOError) => "")       // Promise<string>

// .finally(fn: () => void): Promise<T>
// выполняется при любом исходе, результат не меняет
const result = fetchData(url).finally(() => closeConnection())

// цепочки
const data = fetchRaw(url)
    .then(raw => parse(raw))
    .catch((e: ParseError) => defaultData)
    .finally(() => log("done"))
```

Правила:
- `.then(fn)` — `fn` вызывается только при успехе; возвращает новый `Promise<U>`. Если `fn` бросает — Promise переходит в ошибку.
- `.catch(fn)` — `fn` вызывается только при ошибке совпадающего типа; возвращает `Promise<T>` с fallback-значением. Неперехваченные ошибки пробрасываются дальше.
- `.finally(fn)` — `fn` вызывается всегда (и при успехе, и при ошибке); не меняет тип и значение Promise. `await` внутри `fn` — ошибка компилятора.

Все три метода — синтаксический сахар над `async/await`. Компилятор разворачивает их в эквивалентный `async` код:
```typescript
p.then(fn)  →  async () => fn(await p)
p.catch(fn) →  async () => { try { return await p } catch (e: E) { return fn(e) } }
```

С error handling:

```typescript
async function fetch(url: string): string throws NetworkError {
    const [err, data] = await httpGet(url);   // callback-API, развёрнутый в await
    if (err) throw new NetworkError(err);
    return data;
}
```

(Оборачивание сырого callback-API через `new Promise((resolve, reject) =>
httpGet(url, (err, data) => ...))` — отложенная executor-модель, будущее;
см. «Promise<T>» выше.)

### Promise.all

Запуск нескольких async задач параллельно:

```typescript
const [users, posts] = await Promise.all([
    fetchUsers(),   // Promise<User[]>
    fetchPosts(),   // Promise<Post[]>
]);

// с error handling — если любая задача бросает, вся группа бросает
const [a, b, c] = await Promise.all([taskA(), taskB(), taskC()]);
```

- Все задачи запускаются одновременно, ждём завершения всех
- Fail-fast: первая ошибка побеждает, остальные задачи отменяются через AbortSignal
- Типы элементов выводятся компилятором из переданных Promise

**Формы захвата результата (#362):**

```typescript
// 1. Деструктурирование (гетерогенные типы — единственная форма для них):
const [a, b] = await Promise.all([taskA(), taskB()]);

// 2. Биндинг всей группы в переменную — только гомогенные value-типы (#362 п.3):
const vals = await Promise.all([make(1), make(2)]);   // vals: Array_T
console.log(vals[0] + vals[1]);
console.log(vals.length);                              // 2
```

Биндинг всей группы компилируется в **non-owning view** (`capacity = 0`) поверх
фиксированного backing-массива `<имя>_data[N]` в state-кадре: значения
раскладываются по слотам items, view живёт до конца кадра, cleanup его не
фрит (guard `capacity > 0`). Гетерогенные value-типы (`i32` и `string` вместе)
или пустой список — E415: деструктурируй группу.

**Eager-items (#398 Ф3/4):** вперемешку с async-вызовами `Promise.all` принимает
eager-промисы — значение `Promise.resolve` (прямое или stored, включая
алиасы) и синхронно завершающийся `new Promise<T>(executor)`:

```typescript
const p = Promise.resolve(7 as i32);
const [x, y, z] = await Promise.all([p, Promise.resolve(5 as i32), work()]);
// x: 7, y: 5 — извлечены в точке; z — из state-слота work()
```

- Eager item **не занимает state-слот** (слот-sync-инвариант eager-модели):
  значение извлекается при unwrap (`p._result` / аргумент `resolve` inline),
  слоты адресуются картой слотов, а не позицией item
- Группа из одних eager-items не делает transition и не поллится — такой
  `await` не может приостановиться
- Гомогенность бинд-формы проверяется по inner-типам всех items: eager item
  участвует наравне с async-вызовом (гетерогенный микс — E415, деструктурируй)
- Rejected eager-промис (прямой или stored) — E415: error-propagation для
  eager-значений появится с error-моделью
- `race` / `any` / `allSettled` eager-items **не принимают** — только прямые
  async-вызовы (E415)
- Голые не-промис значения (TS auto-wrap `Promise.all([1, x])`) не
  поддерживаются — оберни в `Promise.resolve`

**Throws-union:** если промисы бросают разные типы ошибок — компилятор выводит их union. Throws-union допустим только в позиции `throws` (не как тип значения), все члены обязаны наследовать `Error`:

```typescript
async function a(): void throws IOError { ... }
async function b(): void throws NetworkError { ... }

// компилятор выводит: throws IOError | NetworkError
await Promise.all([a(), b()])

try {
    await Promise.all([a(), b()])
} catch (e: IOError) {
    console.log("io error:", e.message);
} catch (e: NetworkError) {
    console.log("network error:", e.message);
}
```

Если все промисы бросают одно и то же — union схлопывается в один тип.

**Порядок при "одновременном" падении:** на однопоточном event loop истинной одновременности нет — порядок обработки детерминирован. Если несколько промисов упали в одном тике, первым обрабатывается тот, чей индекс в массиве меньше. Остальные ошибки теряются. Для сбора всех ошибок используй `Promise.allSettled`.

### Promise.any

Ждёт **первого успешного**. Если все задачи завершились ошибкой — бросает ошибку последней:

```typescript
// возвращает первый успешно загруженный ресурс — settles с единственным
// значением, поэтому destructuring с одним элементом паттерна (#362 п.4):
const [data] = await Promise.any([
    fetchFromMirror1(url),
    fetchFromMirror2(url),
    fetchFromMirror3(url),
])
```

- Тип результата: `T` (общий тип всех Promise)
- Если хотя бы одна задача успешна — остальные отменяются
- Если все задачи бросают — `Promise.any` бросает ошибку последней завершившейся
- Группа сходится (settles) с одним значением: паттерн из одного элемента; несколько элементов — E415

### Promise.race

Ждёт **первого завершившегося** — успех или ошибка:

```typescript
// таймаут через Promise.race
async function withTimeout(ms: i32): never throws TimeoutError {
    await sleep(ms)
    throw new TimeoutError()
}

// первое завершившееся — единственное значение: один элемент паттерна (#362 п.4)
const [result] = await Promise.race([
    fetchData(url),
    withTimeout(5000),
])
```

- Возвращает результат первой завершившейся задачи (или бросает её ошибку)
- Остальные задачи отменяются
- Тип результата: общий тип всех Promise в массиве
- Группа сходится с одним значением: паттерн из одного элемента; несколько элементов — E415

### Promise.allSettled

Ждёт **всех**, собирает результаты включая ошибки — никогда не бросает:

```typescript
type SettledResult<T, E extends Error> =
    | { status: "fulfilled"; value: T }
    | { status: "rejected";  error: E }
```

Возвращает **кортеж** — каждый элемент типизирован по своему промису:

```typescript
async function fetchUser(id: i32): User throws NetworkError { ... }
async function validateForm(data: FormData): void throws ValidationError { ... }

const [r1, r2] = await Promise.allSettled([fetchUser(1), validateForm(data)])
// r1: SettledResult<User, NetworkError>
// r2: SettledResult<void, ValidationError>

match (r1) {
    { status: "fulfilled", value } => console.log(value.name)
    { status: "rejected",  error } => console.log(error.message)  // error: NetworkError
}
```

- Никогда не бросает — все ошибки в результате
- Порядок результатов соответствует порядку задач в массиве
- Используй когда нужно знать результат каждой задачи независимо от других

**Сравнительная таблица:**

| Метод | Ждёт | При ошибке | Результат |
|-------|------|------------|-----------|
| `Promise.all` | всех | бросает сразу | `T[]` (или кортеж) |
| `Promise.any` | первого успешного | бросает если все упали | `T` |
| `Promise.race` | первого (любого) | бросает если первый упал | `T` |
| `Promise.allSettled` | всех | не бросает | `SettledResult<T>[]` |

### Модель параллельности: await = последовательность, комбинаторы = параллельность

`await` — точка ожидания **внутри одной задачи**: код после await выполняется
только после завершения ожидаемого. Сам по себе await параллельности не
создаёт — как и в TypeScript/Rust: `await a(); await b();` в JS тоже
последовательно. Параллельность дают комбинаторы: `Promise.all / race / any`.

Кодеген: машина родителя держит машины-детей как **value-поля** (ноль heap,
П1) и за раунд polling'a продвигает каждую на шаг; пока хоть одна не готова —
родитель приостанавливается и возвращает управление планировщику
(`TSC_RUN_ASYNC`: busy spin / libuv idle). Аналогия — статические задачи
embassy (Rust на bare metal).

**Расхождение с TS (мотивировано П1, канон Ф1 #398):** промисы ленивые —
вызов стартует в точке первого await, не в точке вызова. Поэтому
`const p1 = a(); const p2 = b(); await p1; await p2;` выполняется
**последовательно** (в TS этот код запускает обе задачи сразу). Параллельный
эквивалент — `await Promise.all([a(), b()])`.

Канонический embedded-паттерн — «несколько вечных циклов» вместо ручного
millis()-автомата на Arduino (`led`, `readButtons` — пользовательские
обёртки над std/hal):

```ts
async function blink(): void {
    while (true) { led.on(); await sleep(500); led.off(); await sleep(500); }
}
async function buttons(): void {
    while (true) { const b = await readButtons(); /* ... */ }
}
async function screen(): void { /* своя машина */ }

async function main(): void {
    await Promise.all([blink(), buttons(), screen()]);  // три «цикла» параллельно
}
```

Три async-функции = три state-машины в static-памяти; `main` поллит их
кооперативно и никогда не возвращается — для bare metal это норма. Никакого
heap, никакого ручного планировщика.

### Фоновые задачи — `spawn(task())` (#403)

Call-форма spawn — **фоновая кооперативная задача** на всех платформах
(не путать с блок-формой `spawn { … }` — OS-поток, см. 11-concurrency и
10-async-ownership §7.8):

```ts
async function job(n: i32): Promise<void> { console.log("job", n); }

async function main(): Promise<void> {
    spawn(job(7));        // зарегистрировать и продолжить сразу
    console.log("after"); // печатается до "job 7"
}
```

Семантика:

- **Eager старт** — задача стартует в точке spawn (в отличие от ленивых
  stored-промисов #362, которые ждут первого await). Caller продолжается
  в том же poll-шаге.
- **Слот на сайт** (embassy-style single-slot task): каждый spawn-сайт
  получает собственный статический слот в BSS — `_bg_task_N` (state-структура
  задачи) + флаг `_bg_task_N_started`. Лимита задач нет: число сайтов известно
  на компиляции, память — static, без heap (П1).
- **Сериализация busy-сайта**: повторный spawn сайта, чей предыдущий запуск
  ещё жив, приостанавливает caller'а (suspend до завершения предыдущего
  запуска) — без паники и без перезаписи живого состояния. Цикл спавнов
  сайта выполняется строго последовательно.
- **Задача переживает спавнера**: слот глобален, драйвер main поллит его и
  после того, как фрейм спавнера завершился (и даже после завершения самого
  async main).
- **Процесс не выходит**, пока жива хоть одна фоновая задача: драйвер
  (`while (!main._done || any task alive)`) поллит main-машину и каждый
  запущенный слот; на libuv — idle-callback c `uv_run`, на cooperative —
  busy-spin, на embedded — тот же цикл в `main()`.
- **Аргументы — move в слот** (контракт copyAwaitArgs): значения копируются в
  поля слота на poll-entry, String-поля ретайнятся по общим правилам async.
  Borrow-параметры (`Ref<T>` / `Mut<T>`) у задачи — **E415**: задача переживает
  фрейм спавнера, заём оказался бы висячим.

Ограничения v1 (все — E415, диагностика в момент эмиссии сайта):

- `spawn(task(args))` только внутри async-функции — фоновой задаче нужен
  кооперативный драйвер async main;
- callee — простое имя async-функции (`spawn(job(7))`; методы/цепочки — нет);
- сигнатура задачи — `Promise<void>`: не-void результат никогда не
  наблюдается (владеющие значения утекли бы); throws-функция — фоновый канал
  ошибок не имеет наблюдателя (используй блок-форму с `await t.join()`).

C-output (desktop, cooperative-цикл в `main`):

```c
static job_state _bg_task_0;
static bool _bg_task_0_started;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_state = 1;
        case 1:                                    /* resume point сайта */
            if (_bg_task_0_started && !_bg_task_0._done) return;  /* сериализация */
            _bg_task_0 = (job_state){0};           /* eager старт в месте spawn */
            _bg_task_0.n = 7;                      /* move аргументов в слот */
            _bg_task_0_started = true;
            /* caller продолжается в том же poll-шаге */
    }
}

int main(void) {
    TSC_INIT();
    main_state _main_sm = {0};
    while (!_main_sm._done || (_bg_task_0_started && !_bg_task_0._done)) {
        if (!_main_sm._done) main_poll(&_main_sm);
        if (_bg_task_0_started && !_bg_task_0._done) job_poll(&_bg_task_0);
    }
    return 0;
}
```

### Правила await

- `await` только внутри `async` функции — иначе ошибка компилятора
- `await` только на `Promise<T>` — `await` на обычном значении ошибка компилятора
- `await` на async-методе (`await obj.m()`) — **легально** (#382 Ф4) для
  простого receiver'а: локальная переменная, параметр или `this` внутри
  другого async-метода. См. раздел «Async-методы» ниже
- `await` на sync-методе (`obj.m()` без модификатора `async`) — E415: метод
  не объявлен `async`; полевой/элементный receiver (`box.item.m()`,
  `xs[0].m()`) и цепочки вызовов — E415: поддерживается только форма с
  простым receiver'ом
- Вызов async-функции вне await-таргета — E415: у async-функции нет обычного
  C-символа (тело компилируется в `<name>_state` + `<name>_poll`), поэтому
  голый вызов в sync-контексте или top-level раньше давал `implicit
  declaration` в gcc. Допустимы две формы: await-таргет (`await a()`) и
  stored-декларация внутри async-функции (`const p = a()`)
- Неразрешимый await-таргет — E415: `await p()` (вызов stored-промиса как
  функции), `await f()` (вызов через alias `const f = work`), `await
  square()` (sync-функция). Ранее такой await молча отбрасывал всё poll-тело
  (пустая программа без диагностики)
- `await` на stored-значении `Promise.resolve(v)` — **легально** (#398 Ф3):
  eager-промис — это готовое значение, await извлекает его на месте без
  state-слота и без приостановки (no-op переход, канон Ф1). Повторный await
  того же значения легален и идемпотентен — в отличие от lazy stored-промиса,
  правило per-invocation на значения не распространяется. Подробности —
  раздел «Eager promises» ниже
- `await` на алиасе (`const a = p; await a`) — **легально** (#398 Ф3/3):
  алиас — честная struct-копия settled-значения, наследующая запись реестра
  корня (eager-значение или синхронно settle'ившийся executor). Цепочки
  (`const b = a`) разрешаются до корня. Переприсвоенный алиас выпадает из
  реестра — его await даёт registry-less E415
- `await` на остальных eager-значениях `Promise<T>` — E415: `Promise.reject`
  (нет распространения ошибок до error-модели), условно/циклически
  settle'ящийся `new Promise<T>(executor)` (pending-значение вне реестра —
  легальна только синхронно settle'ящаяся форма), Promise из
  параметров/sync-функций и переприсвоенные алиасы (нет записи в реестре —
  легальна только декларация `const p = Promise.resolve(v)` или её
  непереприсвоенный алиас — см. ниже)

```typescript
// ✅ ok
async function foo(): i32 {
    return await bar();   // bar(): Promise<i32>
}

// ❌ await вне async функции
function bad(): void {
    await foo();   // error: await outside async function
}

// ❌ await на не-Promise
async function bad2(): void {
    const x: i32 = 42;
    await x;   // error: cannot await i32, expected Promise<T>
}

// ❌ await на sync-методе
async function bad3(): void {
    const c = new C();
    const v = await c.m();   // E415: the method is not declared 'async'
}

// ❌ await на async-методе со сложным receiver'ом
async function bad4(): void {
    const box = new Box();
    const v = await box.item.m();   // E415: only a simple-receiver async
                                     // method ('obj.m()') can be awaited
}
```

### Stored promises (`const p = a()`)

Промис можно сохранить в переменную и await'нуть позже (#362 п.2). Вызов
**отложен** (lazy): работа стартует в точке первого `await p`, не в точке
декларации.

```typescript
async function a(): i32 { return 1; }

async function main(): void {
    const p = a();          // вызов отложен — C-символа нет, кадр не тронут
    const v = await p;      // здесь вызов стартует: sub-state + poll + unwrap
    console.log(v);         // 1
}
```

Stored promises работают и как items групп:

```typescript
const x = a();
const y = b();
const vals = await Promise.all([x, y]);   // оба резолвятся через реестр deferred
```

Алиас stored-вызова (`const q = p`, #398 Ф3/3) — то же самое имя для того же
отложенного вызова: без поля кадра и без эмиссии, как сама stored-декларация.
Правило per-invocation канонизируется на корень: `await q` и повторный
`await p` — это await'ы **одного** вызова, поэтому оба легальны и идемпотентны
(#398 Ш3, TS-parity #383).

**Порядок объявления callee не важен (#409, П2 hoisting).** TS поднимает
декларации функций, поэтому `const p = b()` обязан компилироваться и когда
`b` объявлена **ниже** вызывающей функции. Компилятор протягивает
forward-defined callee pre-pass'ом до скана тела (pull-on-demand — тот же
механизм, что у await-маршрута); раньше регистрация deferred требовала уже
эмититанной `b`, и порядок источника решал между «работает» и ложным E415.

**Никогда не await'нутый stored-вызов не стартует** — независимо от порядка
объявления callee: вызов мёртв (реестр deferred живёт до конца функции,
первого `await p` не было). **Взаимный stored-цикл** (`a` хранит `b()`,
`b` хранит `a()`) — ошибка компиляции `error[E429]`: если awaits потребляют
промисы — стейт-структуры вкладываются друг в друга (та же причина, что у
E307), если не потребляют — цикл мёртв целиком (в TS оба вызова стартовали
бы eagerly). Self-stored рекурсия без await остаётся warn-only (W006).

Повторный прямой `await p` идемпотентен (#398 Ш3): вызов settles один раз,
каждый await-сайт читает тот же результат. Механика: все прямые await-сайты
одного канонического имени делят один state-слот `_await_N`; в кадр
добавляется `bool _aw_started_N` (только у канонов с ≥2 сайтами — одиночный
await инициализирует слот безусловно, без мёртвого флага), и каждый сайт
эмитит guard `if (!self->_aw_started_N) { init + copyArgs; }` — первый
дошедший до слота сайт стартует вызов, повторный poll settled-слота
безвреден (финальный case sub-state повторно исполняется, но retain/release
аргументов сбалансированы внутри одного выполнения; результат читается
заново).

```typescript
async function a(): i32 { return 1; }

async function main(): void {
    const p = a();
    const v1 = await p;     // вызов стартует здесь: slot _await_0
    const v2 = await p;     // идемпотентно: тот же slot, settled
    console.log(v1 + v2);   // 2
}
```

**Ограничения (E415):**

- Использование `p` как значения (`console.log(p)`, арифметика) — промис
  не является значением: await'ь его первым (`const v = await p`).
- Голый вызов `a();` без захвата — fire-and-forget отбрасывает промис и
  глотает ошибки: `const p = a(); const v = await p`.
- Смешанное потребление записи реестра — правило per-invocation: одна запись
  deferred-реестра даёт **один** item комбинатора. Прямые повторные
  `await p` / `await q` (алиасы одного корня) легальны и идемпотентны
  (#398 Ш3); но прямой await **после** использования `p` как item группы
  (или второй item из той же записи) — E415: каждый stored-вызов выполняется
  ровно один раз. Чтобы выполнить вызов снова — новая декларация:
  `const p2 = a()`.
- `.then`/`.catch`/`.finally` на stored-промисе — chaining требует
  eager-значение `Promise<T>`; await'ь промис первым.
- Stored-декларация вне async-функции (в sync-функции или на top-level) —
  реестр deferred существует только внутри async-кадра.

### Eager promises (`const p = Promise.resolve(v)`)

`Promise.resolve(v)` создаёт **уже resolved** значение — не задачу (#398 Ф3).
В async-функции оно живёт полем state-кадра (`Promise_T p`), а `await p`
извлекает значение на месте: `v = self->p._result`. Это не приостановка —
готовый промис никогда не отдаёт управление планировщику, поэтому eager-await
не занимает state-слот (`_await_N`) и не порождает переход `case N` (канон Ф1:
await на ready-промисе — no-op переход).

```typescript
async function main(): void {
    const p = Promise.resolve(42 as i32);   // кадр: Promise_i32 p
    const v = await p;                      // v = p._result, без слота
    console.log(v);                         // 42
}
```

**Правила:**

- Аннотация `const p: Promise<i32> = Promise.resolve(7)` контекстуально
  типизирует литерал — annotation выигрывает у вывода (голый `7` иначе
  взял бы defaultNumber, f64)
- Повторный `await p` легален и идемпотентен: значение, а не consumable —
  правило per-invocation (#362 п.2) ограничивает только item-потребление
  lazy stored-вызовов (прямые повторные await — см. Stored promises, Ш3)
- Прямая форма `const v = await Promise.resolve(x)` эквивалентна `const v = x`
- `await p;` как ExprStmt — no-op (проверка легальности выполняется, значения
  нет)
- Деструктуризация `const [x] = await p` — E415: eager-промис сходится одним
  значением; await'ь его в переменную (`const v = await p`)
- Алиасы (#398 Ф3/3): `const a = p` — struct-копия settled-значения в своё
  поле кадра (`self->a = self->p;`), наследующая запись реестра корня.
  `await a` извлекает `self->a._result` — тем же in-place-механизмом, без
  state-слота; повторные await легальны и идемпотентны (копия — тоже
  значение). Цепочки (`const b = a`) разрешаются до корня и наследуют его
  inner-тип. Алиас через `let` без переприсвоений эквивалентен `const`

**Цепочки на eager-промисе — приёмник не обязан быть Ident (#463, реализовано):** `Promise.resolve(v).then(cb1).then(cb2)` — цепочка метод-вызовов, чей корень не переменная, а конструктор. Цепочка разворачивается тем же chain-механизмом, что и для значений (#459), со своими правилами эмиссии:

- static-ctor-звено (`Promise.resolve`/`Promise.reject`) эмится из call-диспетчера (как standalone-вызов, #398 Ф3) в типизированную временную `_chain_N`; целевой тип — тот же target rule: аннотация левого края выигрывает, иначе вывод из аргумента (resolve — тип аргумента, дефолт int32_t; reject — `Promise_<T>_<E>`)
- промежуточные `.then`/`.catch`/`.finally`-звенья на промис-типизированном темпе **не отбрасываются**: результат каждого звена становится приёмником следующего (`_then_N = adapter(_chain._result)` → `_chain_N+1 = {._result = _then_N}`), финальное звено кормит декларацию левого края — пропуск звена молча читал бы корневой промис
- staged env всех колбэков одного statement'а — тот же post-stmt flush (#337, §6.1 06-closures): оба destroy'я цепочки стоят в одном флеше

Свидетель: `10-async/env-release/chain-on-receiver` — значения протекают по звеньям (5+1=6, 6+2=8) и heap-баланс 1/1/0.

**Ограничения (E415):**

- `await` на `Promise.reject` (stored или прямой) — распространения ошибок
  для eager-значений нет до error-модели; используй `Promise.resolve`
- `await` на `new Promise<T>(executor)` — синхронная модель (#398 Ф3/2):
  легален, только если анализ доказывает ровно один безусловный `resolve`
  (прямая линия; if/else с settle в обеих ветках). Условный settle (`if` без
  `else`), settle в цикле, второй потенциальный settle после первого —
  значение строится как pending, `await` — E415: JS-семантика first-wins
  против C-присваиваний last-wins расходится, и значение уходит из модели.
  Сама конструкция при этом легальна (П2 — как в TS)
- `await` на Promise-значении без реестра (параметр, возврат sync-функции,
  переприсвоенный алиас `let a = p; a = ...`) — легальна только декларация
  `const p = Promise.resolve(v); await p` (или её непереприсвоенный алиас),
  синхронно settle'ящийся executor или вызов async-функции. Переприсвоенный
  алиас выпадает из реестра: копия могла получить другое значение, и await
  честно отказывается, пока модель присваиваний не землилась (#398 Ф3/3)

### Async-методы (`await obj.m()`)

Метод класса с модификатором `async` (#382 Ф4) компилируется в ту же
state-машину, что и свободная async-функция, но с mangled-именем `C_m` и
receiver'ом в кадре. `this` внутри poll — алиас на поле кадра: обращение
`this.total` рендерится как `self->_this->total`.

```typescript
class Calc {
    total: i32;
    async double(x: i32): i32 {
        const v = await this.process(x * 2);
        this.total = v;
        return this.total;
    }
    async process(x: i32): i32 { return x; }
}

async function main(): void {
    const c = new Calc();
    const v = await c.double(21);
    console.log(v);   // 42
}
```

```c
/* сгенерированный C: state-кадр async-метода */
typedef struct {
    int32_t _state;
    int32_t _result;
    bool _done;
    Calc *_this;      /* receiver: заимствован, не в cleanup-наборе кадра */
    int32_t x;
} Calc_double_state;

/* вызывающая сторона пишет receiver до аргументов */
self->_await_0._this = &self->c;
self->_await_0.x = 21;
```

**Модель и порядок эмиссии:**

- Классы эмиттируются до функций (Phase A до Phase B): async-методы
  регистрируются в реестре до вызывающих их функций. Обратный порядок
  (метод await'ит свободную async-функцию, объявленную ниже по файлу)
  разрешается pull'ом по требованию — как hoisting Ident в выражениях
- Receiver — только простая форма: локальная переменная, параметр или
  `this` внутри другого async-метода. `obj.m()` с полевым/элементным
  receiver'ом (`box.item.m()`, `xs[0].m()`) и цепочки вызовов — E415
- Классы всех трёх раскладок — heap (`&obj` от `C *`), stack и static pool
  (`&obj` от значения) — receiver адаптируется автоматически
- `throws` работает как у свободных async-функций: Result-слот в кадре +
  divert в try/catch на await-сайте
- Async-методы допустимы как items групп: `await Promise.all([c.a(),
  this.b()])` (all/race/any/allSettled) — receiver и аргументы копируются
  в item-кадры до первого poll

**Ограничения:**

- E412 — формы объявления: `static` async-метод (self не влезает в модель
  указателя), `async` конструктор (`new`), `move` async-метод (self по
  значению), async-метод в `implements` (vtable-диспетчеризация `void
  *_self` не имеет async-модели)
- E415 — использования: вызов без await (`c.double(21);`), stored-форма
  (`const p = c.double(21)`), await на sync-методе, await на
  сложном receiver'е (см. выше)
- Саморекурсия `this.m()` не ловится проверкой W006 (анализ смотрит на
  callee-Identifier, а не Member) — известная граница; бесконечная
  рекурсия async-метода на desktop проявится как рост кадров планировщика

### Позиции await и передача аргументов

`await` допустим в любой позиции выражения, не только в топ-позиции стейтмента.
Компилятор поднимает вложенный `await` в отдельную temp-декларацию перед
использующим стейтментом (как Rust поднимает `.await` в отдельный стейтмент):

```typescript
async function main(): void {
    console.log(await processItem(21));   // поднимается:
    // const _aw_0 = await processItem(21);
    // console.log(_aw_0);
}
```

Аргументы await-вызова копируются в state-фрейм callee до первого poll
(`self->_await_N.<param> = <arg>`): poll-функция пользовательского async не
имеет C-параметров — параметры живут полями стейта, и без копирования callee
опрашивал бы нулевой фрейм. Подъём и копирование — деталь кодегена, исходный
TSC не меняется.

### Await ввода-вывода (std/io) — poll-семантика

`await` над std/io (`readLine`, `readAll`, `writeAll`, `write`, `pipe`) использует
тот же контракт state machine, что и остальной async: `tsc_*_async` готовит
состояние, `tsc_*_poll` продвигает операцию, `if (!_done) return` возвращает
управление планировщику.

Отличие от таймеров и сети: **poll инкрементален, но блокирующ**. Один вызов
poll = один чанк транспорта (для `readLine` — один байт, для `pipe` — один
read- или write-чанк). Между чанками state machine получает управление —
кооперативность есть; но ожидание самих данных внутри чанка блокирует поток
(desktop fds, AVR UART). Неблокирующее мультиплексирование (select/IOCP) —
будущая работа; на практике это означает: пока `readLine` ждёт строку, другие
async-функции в том же цикле не крутятся.

```c
/* сгенерированный C: await process.stdin.readLine() */
self->_await_0 = tsc_read_line_async(tsc_stdin());   /* init: только malloc буфера */
tsc_read_line_poll(&self->_await_0);                  /* один байт за вызов */
if (!self->_await_0._done) return;                    /* ждём следующий poll */
opt_String line = tsc_read_line_take(&self->_await_0); /* '\n' не включён; null = EOF */
```

EOF: `readLine` даёт `string | null` — `null`, если EOF наступил до первого
байта (`tsc_read_line_take` сворачивает флаг `_eof` в optional); `if (line == null)`
сужает в else-ветке до `String`. Пустая строка из потока — легальное значение,
отличное от EOF. На AVR EOF нет — UART-чтение блокируется до первого байта.
Подробности — `14-stdlib-io.md` §Poll-семантика.

### FFI promises — `declare`-функции с Promise<T>

`declare function` с возвратом `Promise<T>` — легальная цель `await` (#398 Ш2).
Promise передаётся **по значению** (`Promise_T` struct by value), поэтому
pending-состояние живёт в хранилище самого extern-символа, а не в кадре
вызывающего. Контракт **extern-poll**:

```ts
declare function httpGet(url: string): Promise<string>;

async function fetch(url: string): Promise<string> {
    const result = await httpGet(url);   // легально
    return result;
}
```

```c
/* сгенерированный C: слот Promise_string, вызов в poll-case */
typedef struct { bool _done; String _result; bool _ok; String _error; } Promise_string;
extern Promise_string httpGet(String url);
/* ...в state-структуре: */
Promise_string _await_0;
/* ...в poll-case: */
self->_await_0 = httpGet(self->url);      /* poll = ПОВТОРНЫЙ вызов */
if (!self->_await_0._done) return;        /* не готово — следующий poll */
self->result = self->_await_0._result;    /* готово — unwrap */
```

Правила контракта:

- **Extern обязан быть неблокирующим readiness-check'ом.** Один poll =
  один вызов extern с теми же аргументами; `_done == false` означает
  «ещё не готово, спроси позже». Блокирующий extern заморозит весь
  кооперативный цикл (то же ограничение, что и у блокирующего std/io).
- **Аргументы пересчитываются на каждом poll.** Вызов эмитится в poll-case,
  поэтому выражения-аргументы (`httpPost(url, "id:" + n)`) вычисляются
  заново при каждом повторном вызове. Держите аргументы extern-await
  простыми (переменные кадра); побочные эффекты в аргументах не допускаются.
- **Fulfilled-only в v1.** `declare` не парсит `throws`, поэтому err-arm
  (`_ok`/`_error`) не читается await-путём: extern либо отдаёт готовый
  `_result`, либо `_done == false`. Error-модель FFI — будущая работа.
- **`Promise<void>`** — typedef без value-полей
  (`typedef struct { bool _done; } Promise_void;`): значения нет, unwrap не
  эмитится, await работает только в statement-позиции по флагу `_done`.
- Typedef `Promise_T` для await-слота эмитится до state-структуры даже если
  `declare` стоит ниже async-функции в исходнике (гарантия порядка).

До #398 Ш2 такой `await` молча пропускался (SILENT-BAD-C: poll-тело не
эмитилось вовсе) — теперь маршрут `kind: 'extern'` в таблице await-целей.

### switch внутри async

`switch` внутри `async`-функции компилируется в `if / else if / else` — **не** в C `switch`. Причина: внешний `switch(self->_state)` уже используется для state machine, и вложенный C `switch` конфликтует с `break`/`continue` внешних циклов.

```typescript
async function handle(code: i32): i32 {
    const x = await fetchValue();
    switch (x) {
        case 1:
            return 10;
        case 2:
            return 20;
        default:
            return 0;
    }
}
```

Генерируемый C-код:

```c
// внутри poll-функции:
// ... await fetchValue() ...
if (x == 1) {
    self->_result = 10;
    self->_done = true;
    return;
} else if (x == 2) {
    self->_result = 20;
    self->_done = true;
    return;
} else {
    self->_result = 0;
    self->_done = true;
    return;
}
```

Правила:

- `break` внутри `switch` в async — просто конец ветки (не генерирует C `break`)
- `break label` / `continue` из `switch` внутри async `while` — `goto` к метке внешнего цикла
- Implicit fallthrough запрещён — проверяется общим хелпером `_validateSwitchFallthrough`
- `case`-тело обрабатывается через async-path (`_emitAsyncStmt`) — `await` внутри `case` корректно генерирует state transitions
- Пустые case (группировка `case 1: case 2:`) поддерживаются — условие `==` комбинируется через `||`

### if внутри async

Ветви `if` в теле async-функции обрабатываются через async-эмиттер (`_emitAsyncStmt`), а не проваливаются в синхронный: вложенные `return <value>` / `throw` / `break` / `continue` внутри ветвей используют протокол выхода state machine (`self->_result = …; self->_done = true; return;` или `goto _cleanup`), как если бы стояли на верхнем уровне тела.

```typescript
async function early(tag: i32): Promise<i32> {
    if (tag > 5) { return 0; }
    return tag;
}
```

```c
// внутри poll-функции:
if (self->tag > 5) {
    self->_result = 0;
    self->_done = true;
    return;
}
```

Правила:

- Если обе ветви завершают управление (`return`/`throw` в каждой), весь `if` считается terminating — код после него недостижим (тот же path-анализ, что и у циклов)
- `await` внутри ветви `if` — **ошибка компиляции E415** (`"await" inside an "if" branch is not supported yet: hoist it above the branch`). Await нужно вынести над условием: `const v = await inner(n); if (n > 0) { return v; }`. Причина: state-machine slicing (разрезание кейсов внутри фигурных скобок ветви) не реализован — сканер `_collectAwaitStates` резервирует слоты под await внутри if, а эмиттер их не порождал бы, await деградировал в вызов несуществующего символа. Компилятор обязан отказывать явно (П6), а не молча генерировать невалидный C
- Автолифтинг: вложенные в выражения await'ы (`if (await check(n)) …` → `const t = await check(n); if (t) …`) поднимаются над `if` автоматически (lift-фаза) — E415 касается только прямых await-хостов (VarDecl/VarDestructArr/ExprStmt/for-await), оставшихся внутри ветви после лифтинга
- `await` внутри тела цикла (`for`/`while`/`do..while`), окружённого try-регионом — **ошибка компиляции E415** (`"await" inside a loop body is not supported yet: hoist it above the loop`). Вне try-региона цикл с await поддержан: сканер `_collectAwaitStates` обходит тела циклов и порождает полноценные slicing-кейсы (условие/init → poll → continue → конец итерации). Внутри try-региона диверт-протокол catch-слота не совместим со slicing-кейсами цикла — без guard'а эмиссия падала бы в синхронную деградацию («returns a promise, not a value»); fallback-guard финальной ветки `_emitAsyncStmt` отвергает это явно (П6) и покрывает прочие вложенные control-flow узлы с await-хостом (`"await" inside a labeled block` / `"await" inside this construct`)
- `await` внутри catch-арма — **ошибка компиляции E415** (тот же fallback-guard: `"await" inside this construct is not supported yet: hoist it above the construct`). Отдельный подтекст (#446): алиас catch-параметра (`const t = e; … await …; throw t`) — это borrow → owned переход через границу resumption: промоушен class-типа в поле SM-структуры требует owner-семантики (retain при входе в поле, release-on-overwrite у каждого writer'а, по образцу #433/#445), которой нет — до реализации slicing'а арма поза отвергается громко, а не тихим invalid C (интерим-контракт П6). Плюс скан тайпит Ident-init арм-локаль через inferType (int32_t) — даже типизация требует catch-парам в preScanTypes
- Опциональное narrowing (`X | null` в ветви) не выполняется — вместо чтения голого `.value` эмитится эквивалентный тернарник `has_value ? x.value : <null-литерал>`; семантика идентична синхронной эмиссии, C-вывод отличается форматом

### async main

Entry point может быть `async` — компилятор запускает event loop автоматически:

```typescript
async function main(): void {
    const user = await fetchUser(42);
    console.log(user.name);
}
```

На desktop/server — стандартный event loop (libuv или аналог).
На embedded — poll loop, скомпилированный в state machine без heap.

### Рекурсивные async функции

Обычная async функция компилируется в state machine фиксированного размера — размер известен на этапе компиляции, память на стеке. Рекурсивная async функция требует state machine неизвестного размера → компилятор обнаруживает рекурсию и автоматически размещает state machine на **heap**:

```typescript
// прямая рекурсия — компилятор обнаруживает, выдаёт предупреждение
async function traverse(node: TreeNode): void {
    const left = node.left       // owned copy до await
    const right = node.right     // owned copy до await
    await process(node)
    if (left)  await traverse(left)    // ← рекурсия
    if (right) await traverse(right)
}
// warning: async function `traverse` is recursive — state machine heap-allocated
```

```typescript
// взаимная рекурсия — тоже обнаруживается
async function ping(): void { await pong() }
async function pong(): void { await ping() }
// warning: mutual recursion detected (ping ↔ pong) — state machines heap-allocated
```

> **Статус реализации:** heap-allocated стейт-машины для рекурсивных async ещё не
> реализованы. Прямая и взаимная рекурсия через `await` — ошибка компиляции
> `error[E307]` с подсказкой переписать итеративно (или через явный стек/worklist).
> Взаимная рекурсия через **stored**-промисы (`a` хранит `b()`, `b` хранит
> `a()`, без await) — `error[E429]` (#409). Без этих ограничителей компилятор
> молча генерировал невалидный C или мёртвый код.

Поведение по платформам:

| Платформа | Рекурсивная async | Поведение |
|-----------|-------------------|-----------|
| Desktop/server | ❌ (пока) | `error[E307]` — heap-стейт-машины не реализованы; после реализации: heap allocation + предупреждение |
| Embedded | ❌ | ошибка компилятора: no heap available |

На **embedded** рекурсивная async функция — ошибка компилятора с подсказкой переписать через явный стек (`u8[]` или `i32[]`) или итеративно.

#### `@stack(name, N)` — явный стек для async-рекурсии

Встроенный декоратор. Создаёт статический стек размером N в BSS. `@stack` — компаньон для случаев когда рекурсия необходима: обход деревьев, парсинг, DFS:

```typescript
import { push, pop, empty } from "std/stack";

@stack("nodes", 64)
async function traverse(root: Node): Promise<void> {
    push("nodes", root)
    while (!empty("nodes")) {
        const n: Node = pop<Node>("nodes")
        await process(n)
        if (n.left)  push("nodes", n.left)
        if (n.right) push("nodes", n.right)
    }
}
```

```c
// C-output — стек в статической памяти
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
        // ...
    }
}
```

Размер N — compile-time константа. Переполнение → паника в runtime.

#### Дополнительные ограничения async на embedded

| Конструкция | Desktop | Embedded |
|-------------|---------|----------|
| Рекурсивная async | ✅ heap | ❌ ошибка → используй `@stack` |
| `Ref<T>` через `await` | ❌ всегда | ❌ всегда |
| `Promise.all` / `Promise.race` | ✅ | ❌ требует heap |
| `@static async function` | работает | обязателен при `allocator: "static"` |

### Отмена задач — AbortSignal

Кооперативная отмена async операций. Компилятор вставляет проверку флага автоматически — разработчик пишет только бизнес-логику.

```typescript
const controller = new AbortController()
const signal = controller.signal

// отменяем через 5 секунд
setTimeout(() => controller.abort(new TimeoutError()), 5000)

try {
    const data = await fetch(url, { signal })
} catch (e: AbortError) {
    console.log("отменено:", e.cause);
} catch (e: NetworkError) {
    console.log("сетевая ошибка:", e.message);
}
```

**`AbortController`:**
```typescript
class AbortController {
    readonly signal: AbortSignal
    abort(reason?: Error): void   // idempotent — повторный вызов no-op
}
```

**`AbortSignal`:**
```typescript
class AbortSignal {
    readonly aborted: boolean      // true после abort()
    readonly reason:  Error | null // reason переданный в abort(), или null

    onAbort(callback: () => void): void  // низкоуровневая очистка (close fd, cancel io_uring)

    static timeout(ms: i32): AbortSignal // хелпер — сигнал который отменяется через N мс
}
```

`AbortSignal.timeout(ms)` — удобный хелпер, не нужен лишний `AbortController`:
```typescript
const data = await fetch(url, { signal: AbortSignal.timeout(5000) })
```

**Автоматические проверки компилятора:**

Если функция принимает `signal?: AbortSignal` — компилятор вставляет проверку в начале каждого state в сгенерированной state machine (каждая `await`-точка):

```typescript
// TSC — пишем только логику
async function loadConfig(path: string, signal?: AbortSignal): Config {
    const raw  = await readFile(path)    // ← автопроверка
    const json = await parseJson(raw)   // ← автопроверка
    return validate(json)
}
```

C-output (каждый state начинается с проверки):
```c
case STATE_READ_FILE:
    if (signal && atomic_load(&signal->aborted)) {
        ctx->state = STATE_ERROR;
        ctx->error = signal->reason ? signal->reason : &AbortError_default;
        break;
    }
    // ... логика чтения ...
```

Компилятор также добавляет проверку в начало длинных циклов `for`/`while`, если внутри есть хотя бы одна `await`.

**`signal.onAbort(callback)`** — для очистки ресурсов которые не управляются через `await`:

```typescript
async function readSocket(fd: i32, signal?: AbortSignal): Buffer {
    signal?.onAbort(() => close(fd))   // закрываем fd при отмене
    const data = await recv(fd)
    return data
}
```

Callbacks вызываются **синхронно** в том потоке который вызвал `abort()`. Никакого `await` внутри callback — ошибка компилятора.

**`AbortError`** — ошибка которую бросает state machine при обнаружении отменённого сигнала:

```typescript
class AbortError extends Error {
    cause: Error | null   // reason из controller.abort(reason)
}
```

**Правила `AbortError` и `throws`:**

- `AbortError` **не объявляется в `throws`** — наличие `signal?: AbortSignal` в параметрах уже является декларацией что функция отменяема. Дублировать в `throws` избыточно.
- Функции **без** `AbortSignal` в параметрах не могут бросить `AbortError` — компилятор это гарантирует.
- `AbortError` ловится через обычный `catch (e: AbortError)` — когда нужно вернуть default-значение или залогировать отмену.
- Для cleanup при отмене — `signal.onAbort(callback)`, не `catch`.

```typescript
// ✅ — AbortError не в throws, signal? уже декларирует отменяемость
async function loadConfig(path: string, signal?: AbortSignal): Config throws IOError {
    return await readFile(path)
}

// поймать отмену — через catch:
try {
    const cfg = await loadConfig(path, signal)
} catch (e: AbortError) {
    return defaultConfig   // graceful fallback при отмене
} catch (e: IOError) {
    throw e
}

// cleanup при отмене — через onAbort, не catch:
async function readSocket(fd: i32, signal?: AbortSignal): Buffer {
    signal?.onAbort(() => close(fd))
    return await recv(fd)
}
```

**Ownership при отмене — cleanup всегда выполняется:**

Когда state machine обнаруживает `signal.aborted`, она не прерывается немедленно — она переходит в режим **unwind**: проходит все cleanup-состояния для живых ресурсов точно так же, как при обычном завершении или ошибке. Owned ресурсы всегда освобождаются:

```typescript
async function process(name: string, signal?: AbortSignal): void {
    const line = await readLine()            // line: owned string (→ String in C)
    // ← если signal.aborted здесь → unwind: tsc_string_release(line)
    await sleep(100)
    // ← если signal.aborted здесь → unwind: tsc_string_release(line)
    console.log(line)
}
```

C-output — при отмене state machine переходит в `STATE_CLEANUP`, не в немедленный выход:
```c
case STATE_SLEEP:
    if (signal && atomic_load(&signal->aborted)) {
        ctx->error = signal->reason ? ... : &AbortError_default;
        ctx->state = STATE_CLEANUP;   // → cleanup, не abort
        break;
    }
    // ...

case STATE_CLEANUP:
    tsc_string_release(ctx->line);    // owned ресурсы освобождаются
    ctx->state = STATE_ERROR;
    break;
```

C-output — зависит от платформы. `AbortSignal` может быть отправлен в `Thread.spawn` (он `Readonly<>`), поэтому `abort()` может прийти из worker thread — отсюда `atomic_bool` на desktop:

```c
/* desktop — abort() может быть вызван из worker thread */
struct AbortSignal {
    atomic_bool    aborted;
    Error*         reason;       // null если нет причины
    AbortCallback* callbacks;    // linked list onAbort-обработчиков
};

/* embedded — нет threads, plain bool достаточно */
struct AbortSignal {
    bool           aborted;
    AbortCallback* callbacks;
    /* reason убран — на embedded нет heap для Error* */
};
```

**`abort()` никогда не выполняет callbacks синхронно** — независимо от того, откуда вызван (event loop или worker thread). Он только атомарно ставит флаг и планирует callbacks на event loop:

```
Worker thread:   abort() → atomic set aborted=true → schedule callbacks на event loop
Event loop:      следующий тик → выполняет onAbort callbacks в своём контексте
```

Это гарантирует отсутствие гонки: callbacks всегда выполняются в event loop, даже если `abort()` вызван из другого потока.

**Взаимодействие с `Promise.race`:**
```typescript
// AbortController позволяет остановить проигравшие задачи
const ctrl = new AbortController()

const result = await Promise.race([
    fetchFromA(url, { signal: ctrl.signal }),
    fetchFromB(url, { signal: ctrl.signal }),
])

ctrl.abort()   // победитель уже вернул результат, проигравший прекратит работу при следующей await
```

**`AbortSignal.any`** — объединяет несколько сигналов в один: срабатывает когда хотя бы один из них отменён:

```typescript
const deadline = AbortSignal.timeout(5000)
const userCancel = controller.signal

const combined = AbortSignal.any([deadline, userCancel])
await fetch(url, { signal: combined })
```

**`signal.addEventListener("abort", cb)`** — альтернатива `signal.onAbort(cb)`, JS-совместимый синтаксис. Принимает только `"abort"` как тип события, остальные — ошибка компилятора:

```typescript
signal.addEventListener("abort", () => cleanup())  // OK
signal.addEventListener("load", () => ...)         // compile error: unknown event type
```

---

### AsyncMutex — координация async-функций

Обычный `Mutex` (из `std/sync`) нельзя использовать между async-функциями на одном event loop: `await mutex.lock()` заблокирует event loop навсегда, если другая async-функция уже держит лок — она никогда не получит управление чтобы освободить.

```typescript
// ❌ Deadlock на event loop:
import { Mutex } from "std/sync"
const mutex = new Mutex()
async function a(): Promise<void> { mutex.lock(); await b(); mutex.unlock() }
async function b(): Promise<void> { mutex.lock(); ... }  // никогда не выполнится
```

Для координации async-функций — `AsyncMutex` из `std/async`:

```typescript
import { AsyncMutex } from "std/async"

const mutex = new AsyncMutex()

async function critical(): Promise<void> {
    await mutex.lock()   // неблокирующий: сохраняет callback в очередь, отдаёт event loop
    try {
        // критическая секция
        await doWork()
    } finally {
        mutex.unlock()
    }
}

// Или через runExclusive — автоматический unlock, включая ошибки:
await mutex.runExclusive(async () => {
    await doWork()
})  // unlock гарантирован даже при throw
```

`AsyncMutex` — честная очередь (FIFO): ждущие корутины пробуждаются по порядку. При `unlock()` следующий ожидающий получает лок на следующей итерации event loop.

**Правило:** `Mutex` (std/sync) — только для синхронного кода и `Thread.spawn`. `AsyncMutex` — для async-функций на event loop. Использование `Mutex.lock()` (блокирующего) в async-контексте — **предупреждение компилятора**.

---
## 5. Async generators — streaming

### AsyncIterator\<T\>

```typescript
interface AsyncIterator<T> {
    next(): Promise<T | null>   // null = exhausted (done)
    close(): Promise<void>      // signal early termination, runs finally blocks
}
```

`null` означает конец потока. Следствие: генератор не может `yield null` как данные — compile error.

### async function\*

```typescript
function* greet(prefix: string): Generator<string> {
    let name: string = prefix
    yield name   // move semantics — передаёт ownership caller'у
}
```

`yield expr` — move semantics. Значение перемещается в state machine struct, затем забирается caller'ом через `next()`. Генератор не может использовать значение после `yield`.

**`throws` в async генераторах** — ошибка пробрасывается через `next()`:

```typescript
async function* gen(): AsyncIterator<string> throws IOError {
    yield "ok"
    throw new IOError("fail")   // next() вернёт rejected Promise<string | null>
}
```

### for await

```typescript
const g = greet("hello")
for (const v of g) {
    if (v == "stop") break   // → вызывает cleanup генератора
    process(v)
}
// cleanup вызывается автоматически при: break, нормальном завершении
```

`for-of` — sugar над `Generator<T>`:

```typescript
// десахаривается в:
const _gen = greet("hello")
while (true) {
    const result = _gen.next()
    if (result.done) break
    const v = result.value
    // body
    if (shouldBreak) break
}
```

### close() семантика

`close()` не прерывает pending `await` — устанавливает флаг. Генератор проверяет флаг после текущего `await`, пропускает следующий `yield`, выполняет `finally`.

```typescript
// генератор приостановлен на yield
// → вызван break в for-of
// → генератор видит что больше не нужен
// → выполняет cleanup (tsc_string_release и т.д.)
```

Параллельный вызов `next()` (пока предыдущий не завершён) — runtime panic. `for await` гарантирует последовательность автоматически.

### return(value) и throw(error)

`AsyncIterator<T>` поддерживает принудительное завершение и инъекцию ошибки:

```typescript
interface AsyncIterator<T> {
    next():                Promise<T | null>
    close():              Promise<void>         // graceful stop, выполняет finally
    return(value: T):     Promise<T | null>     // завершить, отдав последнее значение
    throw(error: Error):  Promise<T | null>     // инъекция ошибки в точке yield
}
```

`return(value)` — завершает генератор, устанавливает флаг `close`, возвращает `value` как последнее yielded значение. Все `finally`-блоки выполняются.

`throw(error)` — инъектирует ошибку: генератор получит её в точке ожидания следующего `next()` как брошенное исключение. Если генератор не поймает — пробрасывается наружу.

```typescript
const gen = greet("hello")
gen.throw(new Error("injected"))   // генератор увидит ошибку при следующем yield
```

Синхронный `Generator<T>` (без `async`) имеет аналогичный интерфейс без `Promise`:

```typescript
interface Generator<T> {
    next():               T | null
    return(value: T):     T | null
    throw(error: Error):  T | null
}
```

### AsyncChannel как AsyncIterator

`AsyncChannel<T>` реализует `AsyncIterator<T>` — можно использовать в `for await`:

```typescript
const ch = new AsyncChannel<Buffer>(16)

// producer:
async function producer(): void {
    for (const chunk of data) await ch.send(chunk)
    ch.close()
}

// consumer:
for await (const chunk of ch) {
    process(chunk)
}
```

### C output

Async generator компилируется в state machine с двумя типами suspension points:

```c
typedef struct { int32_t _state; String name; bool _done; String _value; } greet_state;
typedef struct { String value; bool done; } greet_result;

// next() возвращает struct { value, done }
greet_result greet_next(greet_state *self, String prefix) {
    switch (self->_state) {
        case 0:
            self->name = prefix;
            tsc_string_retain(self->name);
            self->_state = 1;
            return (greet_result){self->name, false};
        case 1:
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->name);
            self->_done = true;
            return (greet_result){(String){0}, true};
    }
    return (greet_result){(String){0}, true};
}
```

State machine аллоцируется на heap по умолчанию. На `allocator: "static"` — используй `@static`, тогда struct генератора идёт в BSS:

```typescript
// Работает на Arduino, AVR, bare-metal ARM — без heap!
@static function* adcSampler(channel: u8): Generator<u16> {
    while (true) {
        yield ADC.read(channel)
    }
}

// Использование — struct на BSS, не на heap
const sampler = adcSampler(0)   // _AdcSamplerGen размещается @static
for (const sample of sampler) {
    UART.write(sample as u8)
    if (sample > 900) break
}
```

```c
/* C-output — same struct/result convention as regular generators */
typedef struct { int32_t _state; uint8_t channel; bool _done; uint16_t _value; } _AdcSampler_state;
typedef struct { uint16_t value; bool done; } _AdcSampler_result;
static _AdcSampler_state _adcSampler_instance;   /* BSS, не heap */

static _AdcSampler_result adcSampler_next(_AdcSampler_state *self) {
    switch (self->_state) {
    case 0: self->_state = 1; /* fall through */
    case 1:
        self->_value = ADC_read(self->channel);
        return (_AdcSampler_result){self->_value, false};
    }
    return (_AdcSampler_result){0, true};
}
```

На `allocator: "none"` — `async function*` с heap-аллокацией → ошибка компилятора. Без `@static` и без `allocator: "none"` также ошибка. `@static` обязателен при `allocator: "static"`.

Обычные (синхронные) генераторы (`function*` без `async`) всегда работают на стеке — heap не требуется ни на каких платформах.

#### `@static function*` — единственный экземпляр генератора

`@static` на генераторе создаёт один экземпляр state machine на всю программу, живёт в BSS.

```typescript
@static
function* scanline(): Generator<u8[256]> {
    while (true) {
        yield renderLine()
    }
}
```

```c
// C-output — статическая state machine
typedef struct { int32_t _state; int32_t n; bool _done; int32_t _value; } counter_state;
typedef struct { int32_t value; bool done; } counter_result;

static counter_result counter_next(counter_state *self) {
    switch (self->_state) {
        case 0:
            self->n = 0;
            self->_state = 1;
            /* fall through */
        case 1:
            if (self->n < 10) {
                self->_value = self->n;
                self->n++;
                return (counter_result){self->_value, false};
            }
            goto _cleanup;
        _cleanup:
            self->_done = true;
            return (counter_result){0, true};
    }
    return (counter_result){0, true};
}

static counter_state _counter_instance;
```

#### `@static async function*` — async генератор в BSS (cooperative scheduler)

Декоратор `@static` на `async function*` создаёт **один экземпляр async state machine в BSS**, используется cooperative scheduler. Без `@static` async generator требует heap-аллокацию (недопустимо на embedded).

##### Синтаксис

```typescript
@static
async function* sensorPoll(): AsyncGenerator<i32> {
    while (true) {
        await sleep(100);
        yield readSensor();
    }
}
```

##### C-вывод

```c
typedef struct { int32_t _state; bool _done; int32_t _value; int32_t _await_id; } sensorPoll_state;
typedef struct { int32_t value; bool done; } sensorPoll_result;

static sensorPoll_result sensorPoll_poll(sensorPoll_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_id = tsc_sleep_register(100);
            self->_state = 1;
            return (sensorPoll_result){0, false};
        case 1:
            if (tsc_sleep_ready(self->_await_id)) {
                self->_value = readSensor();
                self->_state = 0;
                return (sensorPoll_result){self->_value, false};
            }
            return (sensorPoll_result){0, false};
    }
    return (sensorPoll_result){0, true};
}

static sensorPoll_state _sensorPoll_instance;
```

##### Ограничения

- **Один экземпляр на программу** — генератор живёт в BSS, не может быть создан несколько раз
- **`@static` обязателен при `allocator: "static"`** — без него async generator требует heap
- **На `allocator: "none"` (heap-only платформы)** — `@static` опционален, но рекомендуется (zero heap overhead)
- **Cooperative scheduling** — используется `Tasks<N>` или ручной poll loop из [13-build.md](../13-build/13-build.md#кооперативная-многозадачность)

##### Связанные декораторы

- `@static function*` (sync generator) — описан выше в этом файле
- `@static let/const` → [04-borrow.md](../04-ownership/04-borrow.md)
- Полный индекс `@static` контекстов: [15-decorators.md](../15-decorators/15-decorators.md#встроенные-декораторы)

### Embedded: альтернативы async generators

На `heap: false` (AVR, bare-metal ARM) async generators недоступны. Streaming реализуется синхронными паттернами:

**Паттерн 1: polling loop** — для медленной периферии:

```typescript
import { UART } from "std/hal"

while (true) {
    while (UART.available()) {
        const byte = UART.read()   // opt_u8: null — буфер пуст
        if (byte != null) process(byte)
    }
    doOtherWork()
}
```

**Паттерн 2: ISR + ring buffer** — для interrupt-driven периферии (UART RX, SPI):

```typescript
import { Volatile } from "std/embedded"
import { interruptDisable, interruptEnable } from "std/avr"
import { UART } from "std/hal"   // UART.read(): opt_u8 — null, если байта нет

// статическая память — не heap, не стек, живёт всё время
const rxBuf: u8[64] = [0, 0, 0, 0, 0, 0, 0, 0,
                        0, 0, 0, 0, 0, 0, 0, 0,
                        0, 0, 0, 0, 0, 0, 0, 0,
                        0, 0, 0, 0, 0, 0, 0, 0,
                        0, 0, 0, 0, 0, 0, 0, 0,
                        0, 0, 0, 0, 0, 0, 0, 0,
                        0, 0, 0, 0, 0, 0, 0, 0,
                        0, 0, 0, 0, 0, 0, 0, 0]
const rxHead = new Volatile<u8>(0)   // пишет ISR
const rxTail = new Volatile<u8>(0)   // читает main loop

@isr("USART_RX")
function onUartRx(): void {
    const next = (rxHead.read() + 1) as u8
    if (next != rxTail.read()) {   // не переполнен
        const b = UART.read()      // RX-флаг поднят — байт в UDR0 уже есть
        if (b != null) rxBuf[rxHead.read()] = b
        rxHead.write(next)
    }
}

// main loop:
while (true) {
    interruptDisable()
    const head = rxHead.read()
    interruptEnable()

    while (rxTail.read() != head) {
        const byte = rxBuf[rxTail.read()]
        rxTail.write((rxTail.read() + 1) as u8)
        process(byte)
    }
}
```

`Volatile<T>` гарантирует что компилятор не закэширует чтение в регистре — критично для переменных разделяемых ISR и main loop.

**Паттерн 3: bulk transfers (DMA + событие в канале)** — для SPI flash, ADC burst. Callback из ISR сознательно не спекируется (реентерабельность); сигнал завершения — событие в static-канале (#330). DMA-контроллер — `std/hal` API `DMA.configure/start/busy` (#340). Буфер объявляется внутри `main` (top-level `let`-массив эмитится в main-пролог и освобождается до `_tsc_main()`); канал — top-level `const` (static BSS, без heap):

```typescript
import { DMA } from "std/hal";

const dmaDone = new Channel<boolean>(1)   // static BSS, без heap

@isr("DMA_COMPLETE")
function onDmaDone(): void {
    dmaDone.trySend(true)   // ISR-safe: без syscalls и аллокации
}

function main(): void {
    let dmaBuf: u8[] = [0, ...]            // heap-выделение один раз
    DMA.configure(dmaBuf, 256)            // tsc_dma_configure(dmaBuf.data, 256)
    DMA.start()                            // tsc_dma_start()
    // main loop:
    const done = dmaDone.tryReceive()
    if (done != null) process(dmaBuf)     // событие завершения из ISR
    if (!DMA.busy()) { /* ... */ }        // tsc_dma_busy(): bool, poll-форма
}
```

Ни один поддерживаемый MCU-профиль пока не имеет DMA-периферии (ATmega328P — без DMA), поэтому обе ветки `hal.h` используют честный instant-completion stub: `DMA.busy()` возвращает `false` сразу после `start()` — паттерн остаётся корректным кодом на всех профилях, профиль с реальным контроллером подставит регистровую реализацию. Рабочие примеры: `test/cases/14-stdlib/hal/dma-bulk-pattern`, `dma-busy-flow`.


---

Threads, ISR, embedded annotations — см. [11-concurrency/](../11-concurrency/)
