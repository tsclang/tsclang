# TSClang — Обработка ошибок

> Spec status: unverified · #205

## Принцип

Синтаксис как в TypeScript (`throw`, `try`/`catch`/`finally`), но под капотом компилируется в **Result-структуры в C** — без `setjmp`/`longjmp`. Это даёт:

- **Zero-cost**: нет сохранения регистров на каждом `try`-блоке
- **Безопасный C interop**: нет `longjmp` через сторонний C-код
- **Корректный ownership**: обычный control flow, компилятор знает все owned переменные

## Объявление функции с ошибками

Функция объявляет `throws` в сигнатуре. Без `throws` — функция не может содержать `throw` (ошибка компилятора). Явное объявление является документацией:

```typescript
function readFile(path: string): string throws IOError { ... }
function fetch(url: string): Response throws IOError | NetworkError { ... }
```

Без `throws` — функция не может содержать `throw` (ошибка компилятора).

## Error — базовый класс

Все ошибки наследуют от `Error`:

```typescript
class Error {
    readonly message: string   // человекочитаемое описание
}
```

**`error.stack`** — опциональное поле, добавляется пользователем в subclass при необходимости (desktop-only). Полный call stack недоступен (нет рантайм-стека в C-output). На embedded обращение к `stack` — ошибка компилятора.

Пример использования `stack` на desktop:
```typescript
class AppError extends Error {
    readonly stack: string   // desktop-only трейс
}
try {
    throw new AppError("not found")
} catch (e: AppError) {
    console.log(e.stack)   // "AppError at src/main.tsc:42"
}
```

На embedded `error.stack` — ошибка компилятора при обращении.

> **Error-класс вне throws-контекста (#369).** `extends Error` класс — это прежде всего класс с ownership: механика `_free` (release `_base.message`), роутинг `e.message` → `e._base.message` и синтез `X_new(String msg)` применяются к **любому** наследнику `Error`, а не только к классам из `throws`-деклараций. Обычное `const e = new MyErr("boom")` без всякого `throw` корректно владеет и освобождает message. Правила конструирования ctor-less наследника: `new X(msg)` — синтезированный `X_new(String msg)` (аргумент доезжает до `_base.message`); `new X()` без аргументов — zero-init `{0}` (message = NULL-строка, безопасна для release).

> **Контракт владения message-аргумента (#371).** Параметр `msg` конструктора Error-наследника (синтезированного и пользовательского `super(msg)`) — **заём (borrow)**: слот `_base.message` владеет собственной ссылкой и делает `tsc_string_retain` при записи; источник сохраняет свой refcount нетронутым. Кол-сайты передают заём: свежий heap-rvalue (`"a" + "b"`, `` `${x}` ``, `String(...)`, heap-функция) материализуется во временный `String _arg_N`, который освобождается сразу после вызова конструктора (statement-boundary механика `argsToC`; throw-пути — sync Result, in-try, async — флашат этот релиз до передачи управления); переменная/поле передаются напрямую, а `retain` в слоте компенсируется их собственным освобождением. Это зеркалит контракт обычных String-полей класса (`this.name = msg`) и закрывает двойное освобождение `new ErrClass("a" + "b")` (раньше steal-присвоение + post-stmt release кол-сайта освобождали одну и ту же строку дважды). Исключение — plain-литерал `throw new Error("..." + x)` (`TscError` без конструктора): остаётся steal-формой, никто не retain-ит и не освобождает. В пользовательском `super(msg)` rvalue-аргумент (`super("a" + "b")`) двигается в слот без retain — float-ссылка rvalue становится слотовой; borrowed-аргумент (`super(msg)`) — с retain, по тем же правилам, что и присвоение String-переменной.

## throw

Бросается экземпляр класса-наследника `Error`:

```typescript
class IOError extends Error { }

function readFile(path: string): string throws IOError {
    if (!exists(path)) {
        throw new IOError(`file not found: ${path}`);
    }
    return read(path);
}
```

> **Конструктор throws-класса (#355, #356).** Пользовательский `constructor` приоритетен: он эмитится как обычный `X_new` — реальные параметры, полное тело, поля-инициализации; `super(msg)` доходит до `TscError _base` через стандартную эмиссию super-вызова. Для ctor-less throws-классов синтезируется конструктор по **всем** полям: параметр `msg` идёт первым, если класс несёт message (объявленное поле `message` или `extends Error`), затем каждое объявленное поле без инициализатора — в порядке объявления (поле `stack` системное — `tsc_capture_stack()` — и параметром не становится; поля с дефолтами инициализируются своими значениями). Хвостовые параметры опциональны как field-defaults TS: `new HttpError("not found")` доезжает до `HttpError_new(STR_LIT("not found"), 0)` — пропущенные поля zero-init (`0`/`false`/`NULL`/`{0}` по типу); пустой message у message-only класса — историческая форма `STR_LIT("")`. Больше аргументов, чем параметров (`new E2("boom", 1, 2)` при двух) — ошибка компилятора E415 (раньше лишние отбрасывались молча, а поля-параметры оставались нулями). Ранее пользовательский ctor затирался синтезом — call-site с реальными аргументами звал однострочный `X_new(String msg)`, невалидный C.

> **Контракт класса throw (#355).** Класс брошенного значения обязан входить (по точному имени) в `throws`-декларацию функции: `throw new OtherErr(...)` внутри `f(): void throws AppError` — ошибка компилятора E415. Раньше чужой класс молча проваливался в Result-union как индекс -1 — невалидный C в лучшем случае, silent type confusion в худшем. Правило общее для sync-функций и worker'ов `spawn throws T` (см. [10-async-ownership.md §7.8](../10-async/10-async-ownership.md)).

> **Бросание сохранённой ошибки (#375).** `throw` принимает не только свежий `new`: `throw a.err` / `throw box.data[0]` (Member/Index-заимствование из живого владельца — Arc-поля, поля объекта, элемент массива) — retain-копия в temp `_thrown_N` (`tsc_string_retain` на `message`), затем flush живых extraction-слотов/Arc'ов, затем запись в Result: владелец сохраняет свою ссылку, Result владеет независимой — без double-release и без утечки. `throw t` (Ident-локаль) — чистый move как раньше: cleanup переменной подавляется, payload переезжает без дублей ссылок; алиас catch-payload (`const t = e`) — заимствование со слот-семантикой: без собственного cleanup и без слот-фри при rethrow, единственный release делает потребитель (#354, контракт формализован в #435 — см. [09-cleanup.md](./09-cleanup.md)). В multi-throw (`throws A | B`) обе позы материализуют tagged-union temp `{.tag = _Err_X, ._i = value}` — класс вне `throws`-списка даёт E415 (как у throw-new). Подробности — [09-cleanup.md](./09-cleanup.md), «Владение на ранних выходах».

## try / catch / finally

```typescript
try {
    const content = readFile("data.txt");
    console.log(content);
} catch (e: IOError) {
    console.log(e.message);
} finally {
    cleanup();  // выполняется всегда
}
```

> **Тип в `catch` обязателен.** `catch (e)` без аннотации типа — ошибка компилятора. Компилятор должен знать, какой Result-структуре соответствует обработчик.

Несколько `catch`-блоков — диспатч по типу:

```typescript
try {
    const r = fetch("https://...");
    process(r);
} catch (e: IOError) {
    console.log("IO:", e.message);
} catch (e: NetworkError) {
    console.log("Network:", e.message);
} finally {
    closeConnection();
}
```

> **Контракт catch-типов (#355).** Каждый catch обязан называть класс, который try реально может бросить (класс из `throws` вызовов внутри try). Чужой класс — ошибка компилятора E415: раньше он молча порождал привязку к несуществующему C-типу. `catch (e: Error)` нормализуется к базовому C-типу `TscError` и допустим против `throws Error`. В multi-catch payload-индекс arm'а — позиция класса в throws-union (`._0`, `._1`…), а не позиция catch-блока: порядок catch произволен, перевёрнутый порядок — валиден.

> **Наследуемое покрытие throws (#356).** `throws Error` покрывает любой throws-класс (все они несут `TscError _base` — и `extends Error`-наследники, и плоские классы из throws-контекста): бросание/проброс `MyErr` в `throws Error` валиден, значение апкастится срезом `._base`. Покрытие вычисляется по иерархии, а не по точному совпадению имён: `throw new Error(...)` валиден и в union `throws FileError | Error` (тег `_Err_TscError`), а `throw new MyErr(...)` в `throws ErrA | Error` апкастится в Error-слот юниона. Обратное неверно: `throws MyErr` **не** покрывает `throw new Error(...)` (downcast) и не покрывает чужой класс — E415 «thrown class … is not covered». Апкаст-пути по владению источником: **fresh** (`throw new MyErr(...)`) — ctor всё retain-ит, слот забирает `_base` целиком, String-поля сверх message освобождаются руками; **move** (owned local / fresh expr) — то же с подавлением cleanup источника; **borrow** (`throw obj.err`, `throw arr[i]`) — `tsc_string_retain(_up.message)`, extras остаются с владельцем; **alias** (re-throw catch-параметра) — плоский срез без retain (консервативные слот-семантики). Catch: `catch (e: Error)` — базовый fallback: в multi-catch биндит `_base`-срез (в union — тернарная цепочка по тегу) и закрывает цепочку простым `else`; catch-блоки после него мертвы по TS-порядку и пропускаются. Arm-слот, получивший апкаст-срез, владеет message и освобождает его в конце arm-тела. Owned-композитные поля (Array_, Map_, value-классы) блокируют апкаст — E415 «would drop its owned fields» (throw-путь) / «upcasting it to 'Error' in catch would leak them» (sync try catch-путь): ловите сам класс или освобождите поля до броска. Sync try/catch (#357-модель) матчит arm'ы по той же иерархии: `catch (e: Error)` ловит подкласс через `_base`-срез с `msgOwned`-релизом в конце arm-тела.

> **Sync try/catch: прямой throw дивертится в ближайший arm (#357, #436).** `try { throw ... } catch (e: X) { ... }` (и без вызовов throws-функций в теле try) компилируется в честный control flow: каждый catch-arm получает метку `_catch_<try>_<arm>` и слот payload `_caught_<try>_<arm>`, объявленный до тела try; `throw` материализует значение в слот совпавшего arm'а и прыгает `goto` на его метку (статическая диспетчеризация — класс известен в точке броска; arm без типа ловит всё, `catch (e: Error)` ловит `TscError` по иерархии #356). **#436: ближайший обработчик выигрывает и в throws-функции** — раньше divert работал только в функциях без `throws`-декларации, и любой прямой throw в try throws-функции уходил в caller (её локальный catch оказывался мёртвым кодом); контракт `throws` теперь покрывает только то, что миновало все try. Дивертится любой payload, не только `throw new`: **owned local** — move (cleanup источника подавляется, слот arm'а освобождает его в конце тела; на top-level move видит main-скоуп); **borrow** (`throw obj.err`, `throw arr[i]`) и **alias** (ident без cleanup, напр. re-throw копии catch-параметра) — retain-copy: слот arm'а получает независимую ссылку на message (и String-extras для same-class arm'а — у goto-формы релиз в конце arm'а безусловен, слот-leak дал бы double-free), владелец сохраняет payload целым и читаемым после try; **fresh expr** — move, как ctor-форма; **upcast** (подкласс в `catch (e: Error)`) — move релизит String-extras руками и двигает `_base`-срез (`msgOwned`), borrow/alias retain-ит только message — extras остаются с владельцем. Arm без параметра ничего не биндит: move/fresh умирает в точке броска (temp + free), borrow/alias остаются с владельцем. Слоты освобождаются в конце arm-тела (`X_free`; TscError-литералы остаются steal-формой). Statement'ы после безусловного `throw` верхнего уровня тела try — недостижимы и не эмитятся; `throw` внутри `if`/`while` работает через обычную эмиссию. **#450: вызов throws-функции или метода в control flow try-тела (`if`-ветвь, тело цикла — со скобками и без) дивертится теми же arm'ами** — Result-вызов `_res_N` скринится на живые arms (`_screenSyncDivertArms`/`_emitSyncDivertArms`, общие с #448): покрытые классы — `goto` на метку arm'а (перепрыгивает `Result_free`, слот arm'а — единственный владелец), непокрытые — propagation-остаток в throws-функции (репак из union-члена `._i`) или точный E415 «no enclosing catch clause matches»; value-плечо не-void вызова в statement-позиции освобождается на happy path; braceless `if (c) fail()` форсируется в блочную форму — раньше Result отбрасывался и ошибка молча проглатывалась (в braced-форме был ложный E415 «requires error handling»). `finally` эмитится после end-метки и выполняется на обоих путях (нормальном и через catch). Класс брошенного значения, не совпавший ни с одним arm'ом: в функции **без** `throws` — ошибка компилятора E415 (раньше try-модель молча выпадала: catch-тела выполнялись безусловно, а код после throw — терялся или выполнялся); в throws-функции throw проваливается в обычный путь propagation (контракт `throws` проверяется там — не покрыт всё равно E415). **`g()?` внутри try — та же поза, что голый вызов (#436):** auto-propagate разворачивается в проверяемый вызов Result-формы, ошибка уходит в локальный catch, а не в caller (`?` избыточен там, где catch побеждает). Синхронный `throw new X(args...)` на ctor-less классе также регистрирует X как throws-класс (синтез-конструктор выше); `Promise.reject(new X(...))` делает то же самое — payload отказов течёт через error-слот Promise как брошенное значение. Класс с собственным `constructor` своей обычной эмиссией и не перерегистрируется. **#437: `throw` — move-точка брошенного ident'а** (та же регистрация, что у assign/arg/return): чтение owned-источника после `throw x` — E002 во всех формах (propagation, divert, async); borrow-формы (field/elem) двигают только слот arm'а, владелец остаётся читаемым.

> **`new X(args)` без конструктора и без throws-семантики (#357).** У обычного (не throws) класса без `constructor` вызов `new X(...)` с аргументами — ошибка компилятора E415 «has no constructor»: аргументам некуда идти, и раньше они молча отбрасывались (`{0}`). Это зеркалит TS («Expected 0 arguments, but got 1»); `@struct`-классы (inline) exempt.

> **#448: catchless try внутри объемлющего try/catch — диверт вместо ложного E415.** Внутренний `try { ... } finally { ... }` без catch, чей throws-call (sync) или awaited throws-call (async) покрывается arm'ом объемлющего try **той же функции**, больше не требует `throws`-декларацию — раньше такая поза давала E415 «must declare 'throws'», хотя обработчик был рядом. **Sync:** внутренний Result-try дивертит `_res_N.error` в слот внешнего arm'а: `goto` на его метку перепрыгивает `Result_free` внутреннего Result, побитовая копия в слот arm'а остаётся единственным владельцем; формы те же, что у прямого divert (#436): bare-arm — temp + free (payload умирает в точке диверта), base-arm — `._base`-срез с ручным релизом String-extras (`msgOwned`), direct arm — move слота; union-callee диспетчеризуется по тегу (`if (res.error.tag == _Err_X)`) внутри одного `!ok`-блока. `finally` внутреннего try эмитится до ветвления и выполняется на обоих путях. **Async:** catchless-try при живом внешнем async try регистрирует call-divert-сайт того же вида, что и прямой await в теле внешнего try: `if (!slot.ok) { внешний_слот = repack; goto внешний_errLabel; }` — классы попадают в collected внешнего try (валидация catch-типов внешнего try работает как раньше); `finally` без `await` — с `await` внутри finally case-split уводит из скоупа локального Result-слота, и catchless откатывается на старый маршрут `self->_result` (E415 в функции без throws). **Непокрытые классы сохраняют старый контракт:** в throws-функции остаток идёт в propagation — одиночный непокрытый класс репакается из своего union-члена `._i` (тип-совместимость проверяет `_wrapErrForCaller` как раньше); строгий union-поднабор после частичного диверта — E415 «union subset … not supported yet» (перенумерация тегов под-юниона не реализована — ошибка вместо молчаливой mistype-копии); без `throws` — E415 с перечислением непокрытых классов («no enclosing catch clause matches»). Гибрид (union-callee, внешний catch покрывает часть классов, функция `throws` остаток): покрытые дивертятся в arm, непокрытый — в throws-контракт; `finally` один, владение payload ровно одно на каждом пути (клетка `throw-site:site=nested-try`, sync и async). Arm-скрининг и диверт-эмиссия выведены в общие хелперы и переиспользуются throws-call'ом в control flow try-тела (#450, блок divert выше).

> **Union catch с привязкой `e`.** `catch (e: IOError | NetworkError)` биндит `e` к общей базе всех классов ошибок (`Error` → `TscError`): доступны общие поля (`e.message`). Если параметр не используется в теле, привязка не генерируется. `e` — заимствование (borrow): владение остаётся у `Result`, память освобождает `Result_free` после catch-цепочки. Поля, специфичные для конкретного класса, через union-`e` недоступны (как в TS — только общие члены union): для них используйте несколько `catch`-блоков (диспатч по тегу). В async — тот же контракт (#434): arm-guard — дизъюнкция тегов членов, бинд — тернарник по тегу; члены клаузы обязаны входить в слот try, иначе E415 (подробности — [10-async-ownership.md](../10-async/10-async-ownership.md), §7.7).
>
> **instanceof в catch.** `instanceof` требует interface type справа; с классами ошибок (`extends Error`) используйте несколько `catch`-блоков вместо `instanceof`.

## Union errors

Функция может бросать несколько типов ошибок:

```typescript
function process(path: string): Response throws IOError | NetworkError {
    const content = readFile(path);  // throws IOError
    return fetch(content);           // throws NetworkError
}
```

Компилятор объединяет `throws`-типы автоматически при вызове функций внутри тела.

## Оператор `?` — propagate

> **Происхождение:** Rust `?` (не существует в TS). В TS `?` — только тернарный оператор и optional chaining (`?.`).
> В TSClang `?` — postfix-оператор error propagation: вызывает функцию, и при ошибке немедленно возвращает её из текущей функции.

> **Disambiguation `?` (propagate) vs `? :` (ternary):**
> TSClang — единственный язык с одновременно postfix `?` (propagate) и `? :` (ternary).
> Правило разрешения неоднозначности — **whitespace-based**, O(1):
>
> | Условие | Значение |
> |---------|----------|
> | **tight** — нет пробела между предыдущим токеном и `?` (`risky()?`) | propagate |
> | **closed** — следующий токен `)`, `]`, `,`, `;`, EOF (`foo(risky()?)`) | propagate |
> | иначе | ternary (`cond ? a : b`) |
>
> Это соответствует конвенциям Rust (tight `?`) и TS (spaced `? :`).
> `?.` (optional chaining) — отдельный токен лексера (QUESTDOT), не конфликтует.

> **В expression context:** Оба оператора (`?`, `!`) работают внутри более крупных выражений. Result type unwrappится, и значение flows в surrounding expression:
> ```typescript
> const len = readFile(path)?.length;     // propagate, then .length on String
> const msg = "size=" + readFile(path)!.length;  // unwrap, concat
> arr[getIndex()?]                          // propagate from index expression
> foo(risky()?)                             // propagate from argument
> ```
> См. также: [Bare throws detection](#bare-throws-detection) — вызов throws-функции без `?`/`!` в expression = error.

`expr?` — если функция вернула ошибку, немедленно вернуть её из текущей функции. Текущая функция обязана иметь совместимый `throws`:

> **Тип выражения `expr?` — `T`, не `Result<T, E>`.** Оператор распаковывает box: результат сразу используется как значение (`readFile(path)?.length` — `.length` на `string`, не на Result).

```typescript
function process(path: string): string throws IOError | NetworkError {
    const content = readFile(path)?;   // propagate IOError
    const r = fetch(content)?;         // propagate NetworkError
    return r.body;
}
```

Несовместимый `throws` — ошибка компилятора:

```typescript
function main(): void {
    const data = readFile("x")?;
    // ошибка: main не объявляет throws, нельзя использовать ?
}
```

> **Покрытие класса ошибки (#355).** `?` проверяет, что класс ошибки callee входит (по точному имени) в `throws` вызывающей функции. Непокрытый класс (`caller throws ErrB`, callee кидает `ErrA`) — E415: раньше ошибка копировалась raw в чужой Result-тип. Наследование пока не учитывается — `throws Error` не покрывает callee `throws IOError` (follow-up). Union-callee: без repack-инга допустима только передача в **идентичный** union caller'а (тот же состав в том же порядке — порядок задаёт нумерацию тегов/полей в C); union → single, single-пропуск и другой порядок — E415. Bare-call (без `?`/`!`) внутри throws-функции проходит ту же проверку.

## Оператор `!` — unwrap или panic

> **Происхождение:** синтаксис заимствован из TS non-null assertion (`x!`), но **семантика изменена** (П3 — лучше чем аналоги).
> В TS `x!` — compile-time no-op: убирает `null`/`undefined` из типа, в runtime ничего не происходит.
> В TSClang `x!` — runtime unwrap-or-panic: если Result содержит ошибку, вызывает `tsc_panic()`.
> Это ближе к Rust `.unwrap()`, чем к TS `!`.
>
> **Почему не как в TS:** TSClang throws-функции возвращают `Result<T, E>`, а не `T | null`.
> TS non-null assertion неприменима к Result — нужен именно unwrap.
> Синтаксис `!` переиспользован для эргономики (привычный glyph) и краткости.

`expr!` — если функция вернула ошибку, вызвать `abort()` (runtime panic). Не требует `throws` у текущей функции:

> **Тип выражения `expr!` — `T`, не `Result<T, E>`.** Как и `?`, оператор распаковывает box; результат сразу используется как значение.

```typescript
function main(): void {
    const content = readFile("config.txt")!;  // panic если ошибка
    console.log(content);
}
```

## Bare throws detection

Вызов throws-функции **без `?`, `!` или assignment** в expression context — ошибка компилятора. Result-struct не может быть молча проигнорирован:

```typescript
function risky(): i32 throws IOError { ... }

// ❌ error: Call to throws function 'risky()' requires error handling: use '?', '!', or assign to a variable first
const x = risky() + 1;           // bare call in binary expression
arr[risky()];                    // bare call in index
foo(risky());                    // bare call in argument
const s = `${risky()}`;          // bare call in template
const obj = { v: risky() };      // bare call in object literal
const arr = [risky()];           // bare call in array literal
new Foo(risky());                // bare call in constructor args

// ✅ assign first — manual Result handling (allowed)
const result = risky();          // no error — programmer handles Result explicitly
if (result.ok) { ... }

// ✅ use ? or !
const x = risky()! + 1;         // unwrap
const x = risky()? + 1;         // propagate (if enclosing function throws)
```

> **Почему assignment allowed:** `let x = risky()` без `!`/`?` намеренно разрешено — программист может хотеть manual Result handling (проверить `.ok`, извлечь `.error` и т.д.). Проверка срабатывает только когда Result используется в expression (где Result-struct дал бы некорректный C).

### Reassignment: `v = risky()`

Повторное присваивание (`v = …`, не декларация) результата throws-вызова в переменную типа `T` **не может** быть manual Result handling — тип слота уже `T`, а не `Result<T, E>`. Правила:

```typescript
let v = "";

// ✅ inside try — the value moves into the slot on the happy path
//    (for an owned string the old value is released first)
try { v = readFile("a.txt"); } catch (e: IOError) { /* ... */ }

// ✅ inside a throws function — auto-propagate, как у bare-call statement
function run(): string throws IOError {
    v = readFile("a.txt");   // ошибка пробрасывается, value мувится в v
    return v;
}

// ❌ E415 где-либо ещё — bare reassignment
v = readFile("a.txt");
// error: Assigning the result of throws function 'readFile()' requires error
// handling: use '?', '!', try/catch, or declare 'throws' on the enclosing function
```

Присваивание в property/элемент (`obj.f = risky()`, `arr[0] = risky()`) пока не поддержано — диагностируется тем же E415 («not supported yet»); используйте временную переменную. До исправления (#353) bare-reassignment молча генерировал invalid C — raw Result в позиции `T`.

### Manual Result handling (assignment)

Присваивание результата throws-вызова переменной без `?`/`!` даёт переменной тип **`Result<T, E>`** — boxed-результат, а не `T`. Поля Result типизированы и проверяются компилятором:

| Поле | Тип | Описание |
|------|-----|----------|
| `.ok` | `boolean` | `true` — успех (активно `.value`), `false` — ошибка (активно `.error`) |
| `.value` | `T` | возвращаемое значение; доступно после проверки `.ok` |
| `.error` | `E` | ошибка; для мульти-`throws` — union всех error-типов |

```typescript
function read(): string throws Err { ... }

const result = read();          // result: Result<string, Err> — не string!
if (result.ok) {                // .ok: boolean
    console.log(result.value);  // .value: string
} else {
    handle(result.error);       // .error: Err
}
```

**Result — не value.** Любое использование Result как значения — ошибка компилятора (E415): арифметика, конкатенация, шаблонная строка, truthiness, унарные операторы, печать:

```typescript
const result = read();
const s = result + "!";         // ❌ E415: cannot use Result<string, Err> as a value
const n = result * 2;           // ❌ E415
const t = `v=${result}`;        // ❌ E415
if (result) { ... }             // ❌ E415
const b = !result;              // ❌ E415
console.log(result);            // ❌ E415
console.log(result.length);     // ❌ E415: property 'length' does not exist on Result<string, Err>
```

Без этой проверки компилятор молча генерировал бы некорректный C: struct в арифметике, struct в `printf` varargs, вызов несуществующей `tsc_Result_*_to_string`.

> **console.* без исключений.** Аргументы `console.log` и других `console.*` подчиняются общим правилам: `console.log(read())` — E415 (bare call), `console.log(result)` — E415 (Result как значение). Неявного unwrap в console не существует — это была недокументированная лазейка, убранная в #318.

> **`.value` без проверки `.ok`** — контракт программиста: чтение неактивного поля union в C — undefined behavior. Компилятор не требует предварительной проверки `.ok` (полный data-flow анализ вне scope), но предупреждает **W014**: чтение `.value`/`.error` переменной Result, у которой ни одного чтения `.ok` нет во всём теле той же функции. Эвристика присутствия, не порядка: любой доступ к `.ok` — прямой, в переменную, в раннем выходе — подавляет предупреждение; проверка после чтения неотличима от проверки до. Возможны ложные пропуски, ложных срабатываний нет.

> **Coverage:** Проверка рекурсивно обходит все nested expressions: binary, member, index, array/object literals, template, call args, ternary, unary, cast, range, new, typeof, drop, yield, await, match. Дополнительно проверяются statement-boundary позиции: условия `if`/`while`/`do-while`/`for`, `switch` discriminant, `throw` value, `return` value (с auto-propagate guard для throws-функций). См. `_checkNoBareThrows` в `codegen.ts` и `_guardResultValue` в `types/helpers.ts` (использование Result-переменной как значения).

### Throws на методах

Методы классов могут объявлять `throws` так же, как функции:

````typescript
class FileReader {
  read(path: string): string throws IOError {
    // ...
  }
}

// ❌ error: Call to throws method 'read()' requires error handling
const reader = new FileReader()
reader.read("data.txt")

// ✅ propagate
const content = reader.read("data.txt")?

// ✅ unwrap
const content = reader.read("data.txt")!

// ✅ assign
const result = reader.read("data.txt")
if (result.ok) { ... }
````

Bare-throws detection работает для методов так же, как для функций: вызов `obj.method()` где метод объявлен с `throws` — ошибка компилятора, если нет `?`, `!` или assignment.

### Math try/catch и non-MathError throws

Внутри `try { ... } catch (e: MathError) { ... }` (math try/catch), вызов throws-функции с **non-MathError** типом — ошибка компилятора. Компилятор не может молча проигнорировать Result-struct (это был бы silent no-op):

```typescript
function risky(): i32 throws IOError { ... }

try {
    const x = 1 / 0;        // ✅ MathError — перехвачено
    const y = risky();       // ❌ error: throws function 'risky()' produces IOError, not MathError; cannot be used in math try/catch
} catch (e: MathError) {
    // ...
}
```

## C-output

`throws` меняет C-сигнатуру функции: возвращаемый тип оборачивается в Result-структуру. Для `throws FileError | NetworkError`:

```c
// Error classes get TscError _base wrapper
typedef struct { TscError _base; } FileError;
typedef struct { TscError _base; } NetworkError;

// Error tag enum — one value per error type
typedef enum { _Err_FileError = 0, _Err_NetworkError = 1 } _ErrTag_FileError_NetworkError;

// Error union — separate typedef
typedef struct {
    _ErrTag_FileError_NetworkError tag;
    union { FileError _0; NetworkError _1; };
} _ErrUnion_FileError_NetworkError;

// Result struct — bool ok + anonymous union of value/error
typedef struct {
    bool ok;
    union { String value; _ErrUnion_FileError_NetworkError error; };
} Result_string_FileError_NetworkError;

// Function name includes parameter type suffix
Result_string_FileError_NetworkError fetch_string(String url) { ... }
```

`try/catch` компилируется в `if/else` по полю `ok` и `error.tag`:

```c
Result_string_FileError_NetworkError _r = fetch_string(STR_LIT("https://..."));
if (_r.ok) {
    String r = _r.value;
    process(r);
    tsc_string_release(r);
} else if (_r.error.tag == _Err_FileError) {
    FileError e = _r.error._0;
    printf("IO: %s\n", e._base.message.data);
} else if (_r.error.tag == _Err_NetworkError) {
    NetworkError e = _r.error._1;
    printf("Network: %s\n", e._base.message.data);
}
Result_string_FileError_NetworkError_free(&_r);   // release caught error (no-op on ok)
closeConnection();
```

Вызов `Result_..._free` — один, после закрывающей `}` catch-цепочки (до `finally`): пойманная ошибка release'ится ровно один раз; ранние `return`/`throw` из catch-арма выходят до free и уносят владение с собой. Подробности — [09-cleanup.md](09-cleanup.md).

Оператор `?`:
```c
Result_string_FileError _res = readFile_string(STR_LIT("x"));
if (!_res.ok) { return (Result_string_FileError){.ok = false, .error = _res.error}; }
String content = _res.value;
```

Оператор `!`:
```c
Result_string_FileError _res = readFile_string(STR_LIT("config.txt"));
if (!_res.ok) { tsc_panic(_res.error._base.message); }
String content = _res.value;
```

**Arc в value-слоте (#370).** `Result<Arc<T>, E>` — ссылка в слоте одна; извлечение `.value` в любом из операторов выше — move без retain: `Node *a = _res.value;` — mutable указатель (release меняет refcount), member-доступ через `->`, ровно один `tsc_arc_release` по смерти биндинга. Детали по всем позам (extraction, `?`, отброшенный вызов) — [09-cleanup.md](09-cleanup.md).

## Ownership при ошибках

Компилятор отслеживает все owned переменные в `try`-блоке. Если выбрасывается ошибка, все уже инициализированные owned переменные корректно освобождаются через обычный control flow — никаких специальных механизмов не нужно, так как это просто `if/else` в C:

```typescript
function process(): void throws IOError {
    const a = new Foo();     // owned
    const b = new Bar();     // owned
    riskyOp()?;              // если ошибка → a и b освобождаются в else-ветке
    use(a, b);
}
```

Генерируется:
```c
// try-ветка
Foo a = Foo_new();
Bar b = Bar_new();
Result_void_IOError _r = riskyOp();
if (!_r.ok) {
    Foo_free(&a);   // компилятор генерирует cleanup для каждого owned
    Bar_free(&b);
    return (Result_void_IOError){.ok = false, .error = _r.error};
}
use(&a, &b);
Foo_free(&a);
Bar_free(&b);
```

## Ограничения

- `throw` запрещён в функциях без `throws` — ошибка компилятора
- `?` запрещён в функции без `throws` — ошибка компилятора
- Исключения нельзя бросать через C interop границы — функции, объявленные как `extern "C"`, не могут содержать `throws`
- `finally` не может содержать `throw` или `return` — ошибка компилятора (неопределённое поведение)

### `?` и `!` в async функциях

Async функции используют другую модель обработки ошибок (try/catch на `await`). Операторы `?` и `!` имеют ограничения:

| Оператор | Условие | Поведение |
|----------|---------|-----------|
| `?` (propagate) | всегда в async | **Ошибка компилятора** — используйте `try/catch` на `await` |
| `!` (unwrap) на throws-func | в async | **Ошибка компилятора** — используйте `try/catch` на `await` |
| `!` (non-null assertion) на non-throws | в async | ✅ Разрешён — не связан с error handling |

```typescript
async function loadConfig(path: string): Promise<Config> throws IOError {
    // ❌ error: '?' error propagation is not supported in async functions; use try/catch on await
    const data = readFile(path)?;

    // ❌ error: '!' error handling is not supported in async functions; use try/catch on await
    const data = readFile(path)!;

    // ✅ try/catch
    try {
        const data = readFile(path);
        return parseConfig(data);
    } catch (e: IOError) {
        return defaultConfig;
    }
}
```

> **Почему `?`/`!` запрещены в async:** Async state machine не может напрямую propagate через `goto cleanup` — ошибки пробрасываются через event loop. `try/catch` компилируется в ветки state machine, что корректно работает с async model.

### Result-структуры и стек на embedded

`throws` оборачивает возвращаемый тип в Result-struct в C. Для малых типов это незначительно (8–16 байт). Для крупных value-типов на памяти-ограниченных платформах (AVR: стек 256–2048 байт) Result-struct может быть заметным:

```typescript
// Matrix4x4 = 64 байта на AVR → _Result_Matrix4x4_Error ≈ 65 байт на стеке
function getMatrix(): Matrix4x4 throws Error { ... }
```

Компилятор учитывает Result-структуры в анализе worst-case стека (см. `stack_size` в Platform Profile) и предупреждает при превышении. Для крупных типов на embedded — предпочитать выходной параметр:

```typescript
// ✅ альтернатива: out-параметр вместо крупного возвращаемого типа
function getMatrix(out: Mut<Matrix4x4>): void throws Error { ... }
```
