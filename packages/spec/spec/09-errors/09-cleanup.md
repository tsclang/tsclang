# Cleanup: Auto-Drop, Result+ARC, goto cleanup

> Spec status: unverified · #205

## Автоматический Drop

> Подробности по ClassName_free для классов — см. [07-classes-ownership.md](../07-classes/07-classes-ownership.md) (раздел «Классы с string-полями»). Async cleanup — см. [10-async-ownership.md](../10-async/10-async-ownership.md).

Компилятор вставляет `_free()` в конце scope владельца. При множественных `return` — единая точка очистки:

```c
void process(User u) {
    if (error) goto cleanup;
    // ... работа ...
cleanup:
    if (u_is_owned) User_free(&u);
}
```

**Result + ARC — `_free` всегда проверяет дискриминант:**

`Result<T, E>` — discriminated union. Когда `?` пропагирует ошибку, T никогда не был создан → утечки нет. Но когда try/catch поглотил ошибку (или `Result` проигнорирован), компилятор генерирует `Result_<T>_<E>_free`, который проверяет дискриминант и вызывает нужный деструктор:

```c
// генерируемый free для Result<void, AppError> (throws class extends Error)
static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);   // базовый TscError владеет message
}

static void Result_void_AppError_free(Result_void_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);              // happy path бесплатен
    }
}
```

Правила эмиссии:

- Вызов — **один**, после закрывающей `}` try/catch: `Result_void_AppError_free(&_res_0);`. Дискриминант проверяется внутри — happy path ничего не платит.
- **Ранние выходы из catch-арма** (`return`, `break`, `continue`, `throw new`) не покидают слот живым: перед выходом компилятор emit'ит `Result_..._free(&_res_N)` для всех живых try/catch-слотов (в порядке обратном вложенности). Free tag-aware — выход по happy-path (в catch-арм не заходили) платит только проверку дискриминанта. Если выход уносит владение ошибкой с собой — см. ниже.
- `TscError` (не-классовый throw) — inline `tsc_string_release(r->error.message);`.
- Throws-классы — через каскад `X_free`. Любой `extends Error` класс получает `X_free` (в throws-контексте и без него, #369): встроенный `TscError _base` владеет `message` — даже если собственных string-полей нет.
- Multi-throw (`throws A | B`) — `switch (r->error.tag)` по слотам `_0`/`_1` юниона `_ErrUnion_`.
- Value-слот: извлечение `value` через присваивание (`v = res.value`) — перенос владения в assign-pose (`if (res.ok) { release старой; v = res.value; }`). Если Result-значение **отброшено** (void-стейтмент без присваивания), при ok генерируется release value-части (`tsc_string_release` / `tsc_array_free_<T>` / `X_free` / `tsc_arc_release`).
- **Владение value-плеча у биндинга позы (#432).** `Result_free` освобождает только error-плечо — у value-плеча ровно один владелец: назначение извлечения. VarDecl-поза (`const s = try { f() } catch {...}`) регистрирует release биндинга в **arm-клинап-фрейм** — отдельный фрейм под rest-блоком: rest-биндинги умирают первыми, биндинг позы — последним (обратный C-порядку деклараций); ранние выходы внутри arm смывают фрейм через `_emitFuncCleanup` — ровно один release на каждом пути (как у локального VarDecl). Arc-слоты не затронуты (свой `_arcLocalStack`-путь, #370/#372). Owned-биндинг позы теряет C-квалификатор `const` — release мутирует слот (то же правило, что у обычного VarDecl). Характерный кейс: `return e` из catch в функции, чей return-тип — сам класс ошибки (`.ok=true, .value=e`): value-плечо доезжает до биндинга позы вызывающего и освобождается там.
- **Async: value-плечо через state machine (#432).** Hoisted-слот классифицируется по **эмитированной free-функции** (`_ensureClassFree` + `_classFreeFn`), а не по собственным String-полям — throws-класс владеет только `_base.message`, `_getStringFields` пуст, слот не доходил до `_cleanup` (утечка на каждом overwrite). Extraction в promoted-слот (`self->x = _result.value`) эмитит **release-on-overwrite** перед присваиванием (классификация слота: String / class-free / array); zero-filled первый раунд — no-op (все release-функции безопасны на нулевом слоте). Голый `await f()` в try (statement-поза) после divert-строки эмитит happy-path release value-части (`if (ok) { ... }`) — зеркально sync-discard. Слот живёт до `_cleanup` функции: печать счётчика живых строк до завершения async-fn видит ещё живого владельца (не утечка); проверка «ноль утечек» — через await-обёртку (churn), чей `_cleanup` отрабатывает до возобновления вызывающего.
- **Async: release-on-overwrite у всех райтеров слота (#433).** Контракт #432 расширен с extraction на **каждого** писателя promoted-слота: generic VarDecl-init (`const marker = "fin" + "!"` в finally/цикле — `tsc_string_release(self->marker)` перед присваиванием), sync-throws-extraction value-плеча, Arc-аллокация (NULL-guarded `X_free` + `tsc_arc_release` перед `tsc_arc_alloc`), `@heap`-аллокация (death-policy `_heapDeathDrop` под NULL-guard). Иначе `_cleanup`-релиз один, а слот перезаписывается каждый раунд — все раунды кроме последнего утекают (finally-локал в цикле ×3 → after=3). Sync-зеркало не затронуто: там finally-локал — per-iteration scope-локал со своим cleanup. Полный контракт — [10-async-ownership.md §7.2](../10-async/10-async-ownership.md).
- **Async: value-плечья группы `Promise.all` (#445).** Обе формы биндинга группы — деструктурированная (`const [a, b] = await Promise.all([...])`) и tuple (`const t = ...`) — владеют своими value-плечами. Раньше скан не типизировал promise-all-элементы (generic `int32_t`-путь), liveness-фильтр демоутил их, и эмиттер биндил владеющие значения в текучие C-локали case'а — без release, без cleanup (утечка каждого раунда; tuple-форма вдобаво классифицировала `t_data[2]` как скалярное String-поле — OOB-релиз в `_cleanup`). Теперь: элементы деструктуры продвигаются в promoted-слоты с типом value-плеча своего item'а (sub — `innerResultCType`, eager — inner-тип) и следуют контракту #433 (release-on-overwrite + `_cleanup`); tuple-поля `<имя>_data[j]` переписываются с release старого элемента, а `_cleanup` обходит их отдельной категорией циклом `0..N-1`. Divert при fail-fast релизит settled ok-сиблингов группы (guard `if (_result.ok)` у Result-item'ов; bind-слот собственный divert оборачивает plain goto вокруг релизов) — упавший item несёт error-arm, ок-сиблинги не брошены. Характерный кейс: цикл ×3 с одним падающим item'ом на i===1 — after=0.
- **Много-стейтментный try-body (#444).** Стейтменты вокруг throws-вызова эмиссируются полностью: до вызова — безусловно (до декларации Result); после void-вызова — полная форма `if (ok) { rest } else { catch }` (при пустом rest — короткая `if (!ok) { catch }`); после value-вызова — rest внутри ok-арма. Rest-регион — полноценный блок: owned-биндинги rest release'ятся в конце arm (LIFO, как у любого блока), ранние выходы внутри arm смывают блок-фрейм; release за пределами arm ссылался бы на имя вне C-скоупа — invalid C. Биндинги before-региона регистрируются в объемлющий блок — как в goto-пути try: release на выходе объемлющего скоупа, ровно один на каждом пути. Async не затронут: hoisting эмитит try-тело целиком. Ограничения до sequential chaining (E415 — громкие вместо молча-неправильных): на верхнем уровне try-тела — не больше одного throws-вызова (второй обходил бы catch: auto-пропагация в throws-функциях, молчаливый drop иначе) и никаких `throw`-стейтментов (catch биндит payload из Result, которого в этой точке ещё нет).
- **Arc в value-слоте (#370).** `Arc<T>` резолвится в голый `T *` — такая ссылка в value-слоте одна, извлечение `.value` — move без retain. Биндинг — mutable указатель без `const` (release меняет refcount), member-доступ роутится через `->` (`a->value`), release — ровно один: в extraction-позе внутри try — при **любом** выходе из happy-блока: ранние `return` / `throw` / `break` / `continue` / авто-пропагация вложенного throws-вызова (`v = throwsF()`, `?`, `return throwsF()`) флашат реестр живых extraction-Arc'ов до выхода (#372), а хвостовой release при fallthrough эмитится последним стейтментом блока (и опускается, если блок уже завершился безусловным выходом); в `?`/auto-propagate позе — через cleanup окружающего блока; в отброшенной позе — `if (res.ok) { tsc_arc_release(res.value); }` после `Result_free`. Порядок flush относительно чтений: возвращаемое значение материализуется во temp (`_ret_N`) до release; у `throw` аргумент конструктора — до (`_thrown_N` / `_arg_N`); `break` внутри `switch` не флашает (break адресует switch, не цикл — двойного release нет), вне switch (цикл/метка) — флашает.

**Каскад владения в полях и контейнерах (#354):**

- **Классы-обёртки без string-полей.** VarDecl класса получает cleanup `X_free(&v)`, если у класса есть `_free` — не только при собственных String-полях, но и при throws-`_base` (владеет `message`) или при class-полях с собственным каскадом. Класс без owned-ресурсов `_free` не получает и cleanup не регистрирует.
- **Каскад `X_free` по class-полям.** `_free` владельца вызывает `_free` каждого class-поля. Вложенный хелпер эмитится раньше (выше по top-level порядку). Циклические графы полей: флаг эмиссии ставится до скана полей — back-edge каскад дропается, а не зацикливается. Class-поля discriminated union требуют per-tag каскада — пока не эмитируется (см. follow-up #354).
- **Присваивание в class-поле** (`obj.f = rhs`) для класса с owned-ресурсами — ownership-aware:

```c
{ X _tsc_tmp = rhs; tsc_string_retain(_tsc_tmp.<owned slots>…); X_free(&obj.f); obj.f = _tsc_tmp; }
```

RHS-borrow (Ident/Member/Index/Ternary) — retain-копия: источник сохраняет свою ссылку (например, catch-bind, переживший Result-слот). Fresh RHS (литерал/конкат/вызов) — move без retain. Прежнее значение освобождается всегда (кроме `x.f = x.f`).
- **`throw t` (Ident) при живом cleanup на `t`** — move: scope-cleanup переменной подавляется, payload переезжает в Result без дублей ссылок (аналог `return e` из catch-арма).
- **`throw <Member/Index>` — заимствованный throw (#375).** `throw a.err` читает ошибку из живого владельца (Arc-поле, поле объекта, элемент массива): temp `_thrown_N` + `tsc_string_retain(_thrown_N._base.message)` — Result владеет независимой ссылкой, владелец сохраняет свою (без retain — double-release `message`; без flush — утечка extraction-слотов/Arc'ов на раннем выходе). Перед записью в Result флашатся живые extraction-слоты и Arc'и — тот же early-exit контракт, что у `throw new` (#372). Multi-throw (`throws A | B`) материализует tagged-union temp `{.tag=_Err_X, ._i = value}` (inline-запись enum-слота struct'ом — невалидный C, раньше именно так); класс бросаемого значения вне `throws`-списка — E415. Ident-поза не тронута: алиас catch-payload (`const t = e; throw t`) — формализованное заимствование (#435): помеченный `_catchBorrow` алиас не регистрирует собственный cleanup (struct-копия шарит refcounted-message слота), флаг распространяется по цепочке (`const u = t`), а `throw`/`return` алиаса пропускает слот-фри — единственный release делает потребитель перемещённого payload. Fall-through-поза (`const t = e; console.log(t.message)`) — единственный release это слот-фри после арма (раньше алиас регистрировал второй `X_free(&t)` — double-release на refcount 1, замаскированный удачей аллокатора).
- **Closure-вызов, возвращающий String** — heap-init: результат вызова владеется стейтментом, после использования — `tsc_string_release(_tmp_N)`.
- **Массивы классовых элементов.** `tsc_array_push_<T>` делает retain-копию owned-строк элемента; `tsc_array_free_<T>` гонит `X_free(&data[i])` по всем элементам. Макросы ссылаются на `X_free`, поэтому хелпер класса эмитится раньше макросов.

**Владение на ранних выходах из catch-арма (#350):**

| Выход | Владение ошибкой | Генерация |
|---|---|---|
| `return <не-e>` / `break` / `continue` | arm не уносит ошибку | `Result_..._free(&_res_N)` перед выходом — ошибка уничтожается здесь |
| `return e` / `return e.message` | переносится в возвращаемое значение | free **не** emit'ится: единственная ссылка уезжает наверх, там её и release'ят (string-члены — после `tsc_string_retain` в return-позе) |
| `throw new E(...)` | заменяется новой | новая ошибка материализуется в темп `_thrown_N` **до** frees (аргументы конструктора могут заимствовать у вытесняемой), затем frees, затем error-path с темпом |
| `throw e` / `throw wrapErr(e)` (Ident/Call) | переносится вверх | free не emit'ится — консервативный перенос единственной ссылки |
| `throw a.err` / `throw box.data[i]` (Member/Index, #375) | независимая копия: Result retain'ит `message` | `X _thrown_N = <borrow>; tsc_string_retain(_thrown_N._base.message);` затем frees живых слотов/Arc'ов, затем error-path с темпом — владелец (`a`, `box`) сохраняет свою ссылку; без retain битовая копия шарила бы `message` с владельцем → double-release |

**try/finally без catch (#350):** finally выполняется первым, затем ошибка **пробрасывается**: в throws-функции `_result = <обёрнутая ошибка>; goto cleanup;`, в обычной — `return <обёрнутая>;`. `try/finally` без catch в функции без `throws` — compile error E415 («try without catch propagates its error: fn must declare 'throws'»). Молчаливое поглощение (`if (!res.ok) { }`) не генерируется. **Исключение (#448):** если catchless-try вложен в объемлющий try/catch той же функции и покрываем arm'ом — ошибки не propagate'ится, а дивертится в слот внешнего arm'а (goto перепрыгивает Result_free — копия в слоте единственный владелец; подробности — [09-errors.md](./09-errors.md), #448). Непокрытые классы — прежний контракт: propagation в throws-функции (E415 без неё, с перечислением классов).

Desktop-рантайм даёт `tsc_debug_live_strings()` — счётчик живых heap-строк (инкремент в `tsc_string_make` при capacity > 0, декремент при последнем release), `tsc_debug_live_arcs()` — счётчик живых Arc-аллокаций (инкремент в `_tsc_arc_alloc`, декремент при финальном release, #370) — и `tsc_debug_live_heap()` — счётчик живых heap-блоков `tsc_malloc`/`tsc_free` (inline-обёртки на desktop; embedded сохраняет zero-cost макросы; #359 п.2). Тесты баланса печатают их до/после и требуют `0` (см. cases/09-errors/cleanup/, cases/07-classes/classes/heap-field-*).

Это гарантирует отсутствие утечек при любом пути выполнения: `goto cleanup` всегда вызывает free для всех Result на стеке функции.

## Стратегия cleanup при `throw` / `?` — `goto cleanup`

Компилятор генерирует единую точку очистки через `goto cleanup` вместо дублирования free-вызовов на каждой `?`-точке. Это даёт O(N+M) строк вместо O(N×M) где N — owned переменные, M — точки propagation.

**Базовый паттерн:**

```c
// TSClang:
// let items = [1, 2, 3]
// doSomething()?
// doOther()?

// C-output:
Array_f64 items = {0};                // ← value type, zero-init
items = tsc_array_create_f64(4);

_r = doSomething();
if (!_r.ok) goto cleanup;            // один goto — не дублируем free

_r2 = doOther();
if (!_r2.ok) goto cleanup;

use(&items);

cleanup:
    tsc_array_free_f64(&items);      // direct free, no NULL-check
    return ...;
```

Все типы на стеке получают **zero-init**: примитивы — натуральный ноль (`0`, `0.0`, `false`), `string` — пустая строка (`STR_LIT("")`), все struct-типы (классы, интерфейсы, массивы, tuple) — `{0}`. Enum без инициализатора — compile error. Cleanup вызывает `_free(&var)` напрямую — `if (!self) return;` внутри `_free` гарантирует безопасность для zero-init переменных.

**Три нетривиальных случая:**

**1. `goto` через объявления переменных — нарушение C99**

В C99 `goto` не может перепрыгивать через объявление переменной. Для value types это не проблема — `Type var = {0};` не вызывает конструктор. Для `Result` и других локальных переменных компилятор использует `{0}`:

```c
// ❌ нарушение C99 (гипотетический pointer-паттерн):
Foo* a = Foo_new();
if (!r.ok) goto cleanup;
Bar* b = Bar_new();  // goto перепрыгнул это объявление → UB

// ✅ реально генерируемый паттерн — value types с {0}:
Result_i32_Err _result = {0};
Array_i32 items = {0};
items = tsc_array_create_i32(4);

if (!r.ok) goto cleanup;  // goto не перепрыгивает объявления
```

**2. Owned переменные внутри циклов**

`cleanup` в конце функции не знает про loop-local переменные. Для них компилятор генерирует inline free перед `goto`:

```c
// TSClang:
// for (let i = 0; i < n; i++) {
//     let tmp = [1, 2]
//     process(tmp)?
// }

for (int32_t i = 0; i < count; i++) {
    Array_f64 tmp = tsc_array_create_f64(2);   // immediate init

    Result_i32_Err _res_0 = process(i);
    if (!_res_0.ok) {
        tsc_array_free_f64(&tmp);              // ← inline free: loop-local
        _result = ...error...;
        goto cleanup;                          // ← затем outer cleanup
    }

    tsc_array_free_f64(&tmp);                  // нормальный путь — конец итерации
}
```

Компилятор определяет scope каждой переменной и генерирует inline free для loop-local перед `goto`.

**3. Вложенные scopes — разные наборы cleanup**

Переменные из внутренних scopes умирают раньше — нельзя использовать одну метку `cleanup` для всего:

```c
// TSClang:
// let items = [1, 2, 3]
// {
//     let inner = [4, 5]
//     if (fail1) throw ...   // нужны: items + inner
// }                          // inner умирает здесь
// if (fail2) throw ...       // нужны: только items (inner уже мёртв)

Array_f64 items = {0};
items = tsc_array_create_f64(4);

{
    Array_f64 inner = tsc_array_create_f64(2);   // immediate init
    if (x < 0) {
        tsc_array_free_f64(&inner);              // inline: inner scope-local
        _result = ...error...;
        goto cleanup;                            // outer cleanup знает про items (не inner)
    }
    tsc_array_free_f64(&inner);                  // нормальный выход из вложенного scope
}

if (!r2.ok) goto cleanup;                        // cleanup: только items

cleanup:
    tsc_array_free_f64(&items);
    return _result;
```

Компилятор **всегда** генерирует value-type паттерн: `Type var = {0};` для outer переменных, `Type var = create(...)` для inner-scope/loop-local.

**Итоговые правила кодогенерации:**

| Случай | Решение |
|--------|---------|
| Несколько `?`-точек | одна метка `cleanup`, `{0}` инициализация value types |
| `goto` через объявления (C99) | value types: `Type var = {0};` — goto не перепрыгивает через init |
| Loop-local переменные | inline `free(&var)` перед `goto`, затем outer `cleanup` |
| `break` / `continue` в цикле | inline `free(&var)` loop-local переменных перед `break`/`continue` |
| Вложенные scopes | scope-local: inline `free(&var)`; outer: через `cleanup` |

Пример cleanup при `break`:

```c
for (int32_t i = 0; i < 5; i++) {
    String s = STR_LIT("hello");
    if (i == 2) {
        tsc_string_release(s);   // ← inline free перед break
        break;
    }
    total = total + i;
    tsc_string_release(s);       // нормальный путь — конец итерации
}
```
