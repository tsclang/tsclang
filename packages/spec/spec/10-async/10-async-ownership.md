# 05b — Ownership в async-функциях

> Spec status: unverified · #205

Async-функции компилируются в state machine (SM) — struct с полями для переменных, живых через `await`. Ownership для строк и классов в SM отличается от синхронного кода.

### 7.1 String params — retain-on-capture

В синхронном коде строковые параметры используют **implicit borrow** (caller не делает retain, callee не делает release). В async-функциях это **небезопасно**: caller продолжает выполнение после первого `await` и может освободить или перезаписать оригинальную строку.

Поэтому строковые параметры при копировании в SM struct **принудительно удерживаются**:

```typescript
async function greet(name: string): void {
    await sleep(100);
    console.log(name);  // name должен быть жив здесь
}
```

```c
static void greet_poll(greet_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_retain(self->name);  // retain-on-capture
            self->_await_0 = tsc_sleep_awaitable(100);
            self->_state = 1;
            /* fall through */
        case 1:
            tsc_sleep_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            tsc_out_string(self->name);
            tsc_out_ch('\n');
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->name);  // cleanup
            self->_done = true;
            return;
    }
}
```

| Аспект | Синхронная функция | Async-функция |
|--------|-------------------|---------------|
| `string` param | Implicit borrow (zero-cost) | Retain-on-capture + cleanup release |
| Caller | Не делает retain | Не делает retain |
| Callee | Не делает release | Release в cleanup |

### 7.2 String locals в SM struct

Строковые локальные переменные, живые через `await`, попадают в SM struct. Инициализация из Ident/Member/Index требует retain (новый владелец):

```typescript
async function process(): void {
    const raw = await fetchData();
    const copy = raw;  // copy из Ident → retain
    await sleep(10);
    console.log(copy);
}
```

```c
// в poll:
self->raw = self->_await_0._result;     // ownership transfer — без retain
self->copy = self->raw;                  // Ident init → нужен retain
tsc_string_retain(self->copy);
```

| Init source | Retain нужен? | Почему |
|-------------|---------------|--------|
| Await result (`self->_await_N._result`) | Нет | Ownership transfer от sub-SM |
| Function call result | Нет | Callee уже retain на return |
| String literal (`"hello"`) | No-op | `capacity=0`, retain = no-op |
| Ident (`self->other`) | Да | Новый владелец, нужен retain |
| Member (`self->obj.field`) | Да | Новый владелец |
| Index (`self->arr.data[i]`) | Да | Новый владелец |

**Re-init слота: release-on-overwrite (#433).** Promoted-поле — единственный владелец значения, а декларация в теле цикла (или в re-polled `finally`) исполняется каждый раунд: `_cleanup`-релиз покрывает только последний. Поэтому **каждый** писатель значения в promoted-слот эмитит release старого значения перед присваиванием — generic VarDecl-init (`tsc_string_release(self->x);` / `X_free(&self->x);` / `tsc_array_free_E(&self->x);` по классификации слота), await-extraction и sync-throws-extraction value-плеча (`#432`), **extraction из группы `Promise.all` (#445)** — деструктурированная форма (`const [a, b] = await Promise.all([...])`: элемент типизируется value-типом своего item'а, попадает в promoted-слот и переписывается по тому же контракту) и tuple-форма (`const t = ...`: release старого `self->t_data[j]` перед новым, eager-элементы — заём stored-promise, без release), Arc/`@heap`-аллокации (§7.9). Zero-filled первый раунд — no-op (все release-функции безопасны на нулевом слоте). Порядок внутри раунда: release старого → присваивание нового → retain (если init — Ident/Member/Index).

### 7.3 Cleanup — `goto _cleanup`

Все exit points SM (return, throw, implicit done, catch fallthrough) перенаправляются на единую метку `_cleanup` внутри switch. Cleanup освобождает все string-поля, вызывает `_free()` для классов с string-полями, и вызывает `tsc_array_free_*` для array-полей:

```c
_cleanup:
    tsc_string_release(self->url);
    tsc_string_release(self->data);
    User_free(&self->user);       // класс с string-полями
    tsc_array_free_i32(&self->items);  // array field cleanup
    self->_done = true;
    return;
```

**Почему `goto _cleanup`, а не inline cleanup:** один блок cleanup вместо N копий release/free вызовов на каждом exit point. На AVR/NES экономия ROM критична.

**Почему безусловный release всех полей:** SM struct инициализируется `{0}` — String поля `{0}` имеют `data=NULL, _refcount=NULL`, release = no-op. Класс-поля `{0}` → `ClassName_free` с `if (!self) return;`. Классы — value types на стеке, `_free` освобождает только string-поля, не `free(self)`. Безопасно.

**Opt-out:** если async-функция не имеет string/class/array полей (только примитивы), cleanup label не генерируется — exit points остаются `self->_done = true; return;` без overhead.

**Array-поля в cleanup:** для каждого array-поля с элементами non-примитивного типа (динамический массив) компилятор генерирует `tsc_array_free_*` в cleanup. Array-поля с `capacity=0` (non-owning) — `tsc_array_free_*` пропускает `free` (см. [08-arrays-ownership.md](../08-collections/08-arrays-ownership.md), Array `capacity` — owning vs non-owning).

**Группа `Promise.all` в cleanup (#445).** Поле `<имя>_data[N]` tuple-биндинга с владеющими элементами (String/Array/класс) классифицируется отдельной категорией `fixedArrayFields`, а не скалярным полем: имя содержит индекс, и скалярная категория релизила бы ровно один (для `[2]` при длине 2 — вообще out-of-bounds) элемент. Cleanup эмитит цикл `for (size_t _ci = 0; _ci < N; _ci++) release(<имя>_data[_ci]);` — zero-filled раунды безопасны (release-функции no-op на нулях), последний раунд умирает здесь же.

**Литералы массивов в expression-позиции (#394 Ф2b).** Литерал `[1, 2]` внутри async-функции (в условии, аргументе вызова, выражении) эмитится через statement-free top-level helper:

```c
static inline Array_i32 _arrlit_2(void) {
    int32_t _b_[] = {1, 2};
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_, _b_, 2 * sizeof(int32_t));
    Array_i32 _r_ = {.data = _d_, .length = 2, .capacity = 2};
    return _r_;   // + retains для borrowed string/class элементов
}
```

Вызов `_arrlit_2()` — чистое выражение без pre-lines, поэтому переживает любой async-контекст оценки (условия, discarded pre-lines через `_selfE`). Heap-стор удовлетворяет инварианту «`capacity > 0` ⇒ heap data» — рост `push` (realloc) и death-site free безопасны. Старая эмиссия `static` + `capacity=0` давала realloc статического указателя (UB) и алиасила один стор между итерациями цикла. Ограничение то же, что было у static-стора: элементы литерала — чистые выражения. Non-owning `capacity=0` в async осталась только у group-binding `Promise.all` (view поверх `<имя>_data[N]` в state-кадре).

### 7.4 Ref\<T\> через await — запрещено

Уже реализовано: если async-функция с `await` имеет параметр `Ref<T>`, компилятор выдаёт ошибку:

```typescript
async function bad(arr: Ref<number[]>): void {
    await sleep(10);  // ❌ Ref<T> cannot live across "await"
}
```

Borrow не может быть сохранён в SM struct — нет гарантии что источник жив после `await`.

### 7.5 Desktop vs Embedded

| Аспект | Desktop | Embedded |
|--------|---------|----------|
| `tsc_string_retain` на capture | `if (_refcount) (*_refcount)++` | No-op |
| `tsc_string_release` в cleanup | Decrement refcount, free при 0 | No-op (ring buffer, нет индивидуального free) |
| `ClassName_free` в cleanup | Release string-полей (без `free(self)`) | No-op |
| Cleanup label | Генерируется при наличии string/class полей | Аналогично (no-op retain/release) |
| `goto _cleanup` overhead | Нет (внутри switch) | Нет |

На embedded retain/release = no-ops. Cleanup всё равно генерируется (для корректности), но не имеет runtime-cost.

### 7.6 Generator cleanup

Синхронные генераторы (`function*`) используют аналогичную SM struct с promoted let-fields. String let-fields в генераторах получают retain перед `yield` и release в cleanup при `_done = true`.

**Retain перед yield:** когда string-переменная инициализируется из Ident/Member/Index (а не из литерала или результата вызова), компилятор вставляет `tsc_string_retain` — генератор становится новым владельцем.

**Cleanup через `goto _cleanup`:** все exit points (return, throw, implicit done) перенаправляются на единую метку `_cleanup` внутри switch. Cleanup освобождает все string-поля и вызывает `_free()` для классов с string-полями — аналогично async (§7.3).

**Opt-out:** если генератор не имеет string/class let-полей, cleanup label не генерируется — exit points остаются `self->_done = true; return;` без overhead.

**Liveness optimization:** переменные, не пересекающие yield-границы и имеющие примитивный тип, не промоутятся в SM struct — остаются локальными переменными внутри case-блока. String/class типы всегда промоутятся (нужен cleanup).

### 7.7 try/catch внутри async: divert и единый слот ошибки (#354, #355)

Каждый throws-await внутри try эмитит divert **до любого чтения `.value`**:

```c
fail_poll(&self->_await_0);
if (!self->_await_0._done) return;
if (!self->_await_0._result.ok) goto _catch_0;   // divert
int32_t v = self->_await_0._result.value;         // .value читается только после ok
```

Правила:

- **Bind-слот** catch-арма — последний **throws**-await try, а не последний await вообще: trailing-таймер или не-throws Promise.all-item не имеют Result-union, из которого можно биндить ошибку.
- **Нормализация в bind-слот (#355).** Bind-слот становится известен только после эмиссии тела try — а упавший ранний throws-await уводит выполнение в catch, когда bind-слот ещё ни разу не запускался: zero-filled слот читается как `ok=false` с пустым payload. Поэтому каждый не-bind divert сайта внутри try после факта переписывается в struct move в bind-слот:

```c
if (!self->_await_0._result.ok) { self->_await_1._result = self->_await_0._result; goto _catch_0; }
if (!self->_await_1._result.ok) goto _catch_0;   // bind-слот — plain divert
```

Владение: байты едут в единственный канонический слот, слот-источник мёртв после divert — catch-бинд и arm-end free видят реальный payload. Правило единообразно для последовательных throws-await'ов и items Promise.all: нормализация делается на уровне try, а не группы.

**Релиз ok-сиблингов при divert группы (#445).** Fail-fast идёт по items по возрастанию; к моменту divert j-го item'а все k < j гарантированно завершились ok, k > j — произвольно (могли успеть settle ok). Отбрасывая группу, divert обязан освободить settled ok value-плечи сиблингов — иначе они остаются в `_await_k._result.value` без владельца. Каждый fail-fast сайт группы несёт релизы всех owning-сиблингов: под guard `if (self->_await_k._result.ok) { ... }` (у упавшего или незапущенного item'а union несёт error-arm — релиз `.value` был бы garbage); non-Result item'ы (`_result` сам значение) — без guard. Сайты вшивают их двумя путями: не-bind сайты — вместе со struct move в bind-слот (релизы внутри скобок до move), bind-слот собственный divert — wrap plain goto вокруг релизов. Той же механикой живёт autoprop вне try (pre-релизы перед записью `self->_result`).
- **Arm-end free.** Fall-through catch-арм освобождает слот `Result_..._free(&self->_await_N._result);` и **возобновляет** выполнение после try (раньше goto `_cleanup` завершал всю SM после одной итерации). Arm-end free эмитится только для reachability-арма: если последнее предложение арма — `return`/`break`/`continue`/`throw`, free после него был бы мёртвым кодом. Ранние выходы из арма (return/break/continue/throw, включая вложенные в `switch`/`if` внутри арма) сбрасывают живой слот перед выходом (#355): выход из catch-арма — это смерть bind-слота, payload не должен переживать метку цикла.
- **`switch` внутри async (#355).** Switch в async-контексте (в теле функции, try или catch-арма) эмитится if/else-цепочкой, а не C-`switch`: `break` в кейсе завершает кейс (просто пропуск хвоста ветки), `continue` — `goto` на метку продолжения внешнего async-цикла (общий `_asyncContinueStack`, с flush живого слота как у обычного `continue`), labeled `break`/`continue` — `goto <label>_break/_continue` c flush. Синхронный C-`switch` здесь неприменим: его `break` подменялся бы async-подменой метки и ломал бы цикл вместо кейса.
- **try без catch.** Ошибка копируется в `self->_result` **до** finally (см. порядок ниже), затем выполняется finally, и функция выходит. Функция без `throws` — E415. **Исключение (#448):** catchless-try, вложенный в объемлющий try/catch той же SM и чей finally не содержит `await`, не пишет `self->_result` — его awaited-ошибка репакается в слот внешнего arm'а (`if (!slot.ok) { внешний_слот = repack; goto внешний_errLabel; }`, классы — в collected внешнего try); `await` внутри finally откатывает на маршрут `self->_result` (case-split уводит из скоупа локального Result-слота). Класс ошибки bind-слота, не покрытый `throws` функции (`throws ErrB` против упавшего `ErrA`), — E415 (#355): копия шла бы raw в чужой Result-тип. Try, чьи await'ы не могут упасть (ни один callee не throws) и в теле нет прямого `throw`, — finally-only: catch-арм, err-путь и E415 не генерируются вовсе.
- **await внутри finally (#355).** Все позы эмиссии finally — finally-only try, err-копия и happy-копия no-catch try, копия после try с catch — маршрутизируются через async-эмиттер: `await` в finally — настоящее состояние SM (слот + poll + контракт), а не bare `*_awaitable(...)`-конструктор без опроса. Await'ы finally сканируются наравне с телом try — их поля объявляются в SM struct. Throws-await в finally покрывается `throws` функции по правилу autoprop-вне-try (своей divert-инфраструктуры у finally нет); non-throws функция — E415.
- **Двойная эмиссия no-catch finally.** Err-копия (в `_err_K:`) и happy-копия (после `_after_K:`) finally — взаимно исключающие пути и **переиспользуют одни и те же await-слоты**: после err-копии нумерация await (awaitIdx/awaitMeta) откатывается, happy-копия получает те же `_await_N`. Номера case'ов при этом не откатываются — метки переходов уникальны.
- **Порядок: propagation до finally.** Копия в `self->_result` делается до, а не после finally: локальный слот `_try_err_<K>` throw-only try — C-локалка case'а и не переживает remount poll-функции через await в finally. Для bind-слотов порядок единообразен. Следствие JS-семантики last-write-wins: `throw` из самого finally перезапишет уже записанный `self->_result`.
- **Implicit done throws-функции (#355).** Async-функция с `throws`, дошедшая до конца тела без явного `return`, пишет `self->_result = (Result_...){.ok = true}`: zero-filled union иначе читается caller'ом как `ok=false`, и каждый caller дивертился бы в catch с пустым payload.
- **`Promise.all([a(), b()])` в try.** Divert на каждый throws-item до деструктуризации; упавший item — struct move в bind-слот try по общему правилу нормализации выше (bind-слот может быть и более поздним throws-await **вне группы**):

```c
if (!self->_await_0._done || !self->_await_1._done) return;
if (!self->_await_0._result.ok) { self->_await_2._result = self->_await_0._result; goto _catch_0; }
if (!self->_await_1._result.ok) { self->_await_2._result = self->_await_1._result; goto _catch_0; }
if (!self->_await_2._result.ok) goto _catch_0;   // поздний throws-await — bind-слот
int32_t x = self->_await_0._result.value;   // только когда все ok
```

throws-await'ы, собирающие в try **несколько классов ошибок** (`ErrA` и `ErrB`), переводят try в union-слот (ниже). throws-await'ы с **одним** классом ошибки, но разными value-типами Result внутри одного try/catch — E415 (bind-режим переносит Result целиком struct-move'ом; правило применяется ко всем throws-await'ам try, не только к items Promise.all).
- **Statement-форма `await Promise.all([...])` (#355 п.12).** Await группы без захвата результата — wait-all c discard значений: слоты + poll + `if (!any done) return;`, затем для каждого throws-item тот же контракт, что у деструктурированной формы — divert внутри try (с регистрацией в awaitMeta для bind-слота) или autoprop в `self->_result` вне try в throws-caller'е. `allSettled`/`race`/`any` в statement-форме `.ok` не проверяют (ошибки — значения / побеждает первый).
- **Ограничения групп Promise (#355 п.12, #362; E415).** (а) Каждый item — прямой вызов async-функции по имени (`Promise.all([a(), b()])`) **или stored promise** (`const p = a(); Promise.all([p])` — item резолвится через реестр deferred-вызовов, вызов стартует в точке await группы). Вызов метода (`l.load()`) и прочие выражения — E415: им нет слота в машине групп, они молча не опрашивались бы (зависание/BAD-C). (б) Захват результата: `race`/`any`/`allSettled` деструктурируются (`const [x] = await Promise.race([...])` — settles с одним значением, паттерн из одного элемента; несколько — E415); `Promise.all` гомогенных value-типов дополнительно биндится всей группой в `Array_T` — non-owning view (`capacity = 0`) поверх фиксированного backing-массива `<имя>_data[N]` в state-кадре, значения раскладываются по слотам items, cleanup view не фрит; запись `r[i] = v` в пределах `length` легальна (#441): в poll-теле приёмник квалифицирован `self->r`, граница записи — `length` (length-bounded checked-write, без append-ветки; рост — E426); гетерогенные типы или пустой список — только деструктурирование (E415 иначе). Поддержка метод-вызовов (method-state typing) — #382.
- **Stored promises (#362 п.2).** `const p = a()` в async-функции — вызов отложен: поля в кадре нет, C-вызова нет; первый `await p` резолвит имя через реестр deferred и запускает обычную await-механику (sub-state + poll + unwrap). Использование `p` как значения — E415 (await'ь первым); голый fire-and-forget `a();` — E415 (промис и ошибки отбрасываются); повторный `await p` перезапускает вызов. **#409:** порядок объявления callee не важен (П2 hoisting) — forward-defined callee протягивается pre-pass'ом до скана тела; никогда не await'нутый stored-вызов не стартует (мёртв, независимо от порядка); взаимный stored-цикл без потребления — E429 (self-stored без await — W006 warn-only; pull'и терминированы E429-пре-сканом по построению).
- **Catch-контракт (#355).** Тип catch-параметра должен совпадать с классом ошибки слота try; `catch (e: Error)` нормализуется к C-типу `TscError`. Чужой класс (не входящий в слот) — E415 (раньше payload молча биндился в неверный/несуществующий C-тип). Для union-слота допустимы несколько catch-армов — по одному на класс; армы проверяются все, диспетчеризация — `if/else if` по `.error.tag` в порядке следования, побеждает первый совпавший (дубликат-класс: второй арм мёртв по TS-семантике, но валидируется).
- **Union-catch клауза (#434).** `catch (e: ErrA | ErrB)` — один арм на несколько классов: guard — дизъюнкция тегов членов (`tag == _Err_ErrA || tag == _Err_ErrB`), `e` биндится к общей базе `TscError` тернарником по тегу (как в sync, #356): доступны только общие поля (`e.message`), классоспецифичные — через отдельные клаузы. `e` — заимствование: владение остаётся у Result-слота, память освобождает `Result_free` arm-а. Каждый член union обязан входить в слот try — иначе E415 (раньше union-аннотация резолвилась как `void *`, арм молча становился wildcard'ом, и тело писало в необъявленный `e` — invalid C).
- **Алиас catch-параметра (#435).** `catch (e: X) { const t = e; … }` — arm-локал `t` не промоутится (lifetime не пересекает await) и эмитится sync-путём прямо в case арма: `X t = e;`. `t` — заимствование payload-слота (флаг `_catchBorrow`, распространяется по цепочке `const u = t`): собственный cleanup НЕ регистрируется — раньше строка `X_free(&t)` попадала в top-level cleanup-стек и флашилась драйвером в `int main(void)`, где `t` не объявлен (invalid C). `throw t` пропускает слот-фри в точности как `throw e` (алиас регистрируется в `catchParams` слота): payload переезжает в `self->_result` единственным владельцем. Fall-through-поза — слот-фри арма остаётся единственным release (как в sync, см. [09-cleanup.md](../09-errors/09-cleanup.md)). Известное ограничение: алиас, чей lifetime пересекает `await` внутри арма, не поддержан (мистайпится scan'ом как `int32_t` и не промоутится — invalid C; требует промоушена с owner-семантикой, отслеживается отдельным issue).
- **Синхронный `throw` внутри try (#355).** Прямой `throw` в теле try (не упавший await) — такой же divert: payload пишется в слот ошибки try, выполнение уходит в catch, после catch-арма поток возобновляется после try. Слот — bind-слот, если try содержит throws-await; иначе (throw-only try) синтезируется локальный слот `Result_void_<Cls> _try_err_<K>` прямо в case'е state machine — поле SM-структуры не нужно. Вложенные `throw` (внутри `if`/`while` в try) проходят тем же маршрутом.
- **Синхронный throws-вызов внутри async (#374c).** Не-await'нутый вызов throws-функции в теле async-функции — самостоятельный маршрут (раньше не принадлежал ни машине await, ни sync-провалу: false-E415 на присваивании, «cannot use Result as a value» на использовании или молчаливое присваивание всего Result-структа в слот значения без проверки `.ok`). Вызов материализуется в локальный слот `Result_… _res_N`, ошибка дивертируется как у `throw`, happy-значение извлекается в цель. Позы: `const/let v = call()`, `v = call()` (Ident-LHS; String-цель сначала релизит старое значение), bare `call();` — Ident-callee только, throws-методы сохраняют sync-E415. В try маркерная строка переписывается в **условный** move (у вызова, в отличие от throw, есть happy-путь):

```c
Result_i32_AppError _res_1 = make_i32(-1);
if (!_res_1.ok) { _try_err_0 = (Result_void_AppError){.ok = false, .error = _res_1.error}; goto _catch_0; }
const int32_t a = _res_1.value;
```

  Слот — bind-слот либо локальный `Result_void_<Cls> _try_err_K`; класс слота при выводе (нет typed catch и thrown-New): typed catch → класс thrown-New → errCls join-сайта → **класс callee** → throws-класс функции; класс callee ≠ классу слота — E415. Вне try — autoprop в `self->_result` (класс callee обязан совпасть с `throws` функции — конверсия ошибок в async не поддержана, E415), non-throws функция — E415. Промоученное значение сканируется как **тип value-арма** (`int32_t a;` в SM-структуре, не весь Result); void value-арм — поля нет вовсе. Извлечение — move: цель становится единственным владельцем value-части (`Result_free` её не трогает); bare-поза с owned-значением (String/Arc/класс/Array) релизит его на happy-пути. Union-error callee (`throws A | B`) поддержан: divert переносит ошибку repack'ом в слот try (union-слот) либо autoprop'ом — repack в union `self->_result` (см. Union-модель ниже).
- **Регистрация throws-классов из throw/catch (#355).** В async-контексте (async-функция/метод, либо top-level программы с top-level await) `throw new X(...)` и `catch (e: X)` делают `X` throws-классом — `TscError _base`, `_new` (пользовательский ctor как настоящий `X_new` с полным телом; синтез `X_new(String)` — только для ctor-less, #355), `_free`-каскад, как у классов из `throws`-сигнатур. `Error` нормализуется к `TscError` и не регистрируется. В синхронном коде класс остаётся обычным: обычная эмиссия конструктора (полное тело) и полей. Класс thrown-значения, не совпадающий со слотом try (кроме `Error`→`TscError`), — E415.
- **`throw` вне try (#355).** Прямой `throw` вне try в async-функции — autoprop: payload пишется в `self->_result`, живые Result-слоты освобождаются, выход через cleanup/done. Non-throws функция — E415.
- **Autoprop вне try.** Не-throws caller — E415: ожидание throws-функции вне try обязано быть покрыто `throws` самой функции (раньше ошибка молча глоталась bare-exit'ом, fn репортила успех). Throws caller, не покрывающий **все** классы callee (`throws ErrB` против callee `ErrA | ErrB`), — тоже E415: raw-копия шла бы в чужой Result-тип. Покрытие — по точному членству в множестве классов, как у sync `?`. Совпало — ошибка копируется в `self->_result` до выхода; молчаливое чтение `.value` из упавшего union не генерируется ни в одной позе. Repack: single callee в union `self->_result` — `{.tag = _Err_Cls, ._i = err}`; union callee в union `self->_result` — plain move (тот же errKey); иначе (differently-composed unions) — E415.
- **Union throws в async (#356 п.3).** `async function f(): Promise<T> throws ErrA | ErrB` поддержан: `_result` — union Result (`Result_T_ErrA_ErrB`, error-арм `_ErrUnion_ErrA_ErrB` с tag), синхронно sync-модели. Машина try/catch выбирает режим слота по **собранным классам** try (классы throws-await'ов/вызовов/прямых `throw`, fallback — typed catch → throws функции):
  - **один класс** — прежние правила (bind-слот либо локальный `Result_void_<Cls> _try_err_K`);
  - **несколько классов** — синтезируется union-слот `Result_void_<key> _try_err_K`; порядок классов — порядок `throws` функции, когда собранные ⊆ throws (максимум plain-move'ов), иначе порядок обнаружения. Каждый throws-site try переписывается repack'ом в слот: single-класс сайта — `{.tag = _Err_Cls, ._i = payload}`, union-сайт с тем же key — plain move, иначе E415 (differently-composed unions). Free слота — `Result_void_<key>_free` (tag-switch по классам).
  - **Partial catch-покрытие распространяет** неперехваченные классы дальше (TS-семантика; осознанное расхождение с sync, где неявное расширение union на catch не делается — sync молча глотает): unmatched-блок после цепочки армов repack'ает payload (single — соответствующий `._i`-арм, несколько — union-move при том же key) в `self->_result` и выходит через cleanup. Функция без `throws` либо с неполным покрытием — E415. Try без catch вовсе — то же правило на весь union-слот.
  - **E415-контракты:** catch-класс не из слота try (включая член union-catch клаузы, #434); direct `throw` класса вне слота; throws-сайт с классами вне слота; непокрытый autoprop (вне try); differently-composed unions в repack. Async-эквивалента sync `catch (e: Error)`-базового арма нет — только точное членство (union-catch клауза `A | B` — точное перечисление, не иерархический fallback).

### 7.8 `spawn throws T` (#354, #355)

Throwing spawn: worker хранит исход в `env->result` и **не** освобождает env — указатель живёт в state-frame caller'а. Не-throws spawn освобождает env внутри worker'а сам. Класс `T` становится throws-классом: `_free` через `TscError _base` каскад, `_new` — как у классов из `throws`-сигнатур (пользовательский ctor эмитится целиком, синтез `X_new(String)` только для ctor-less, #355).

**`join()` наблюдает ошибку (#355, п.13).** `await t.join()` обязан показать исход worker'а вызывающему коду — молчаливый дроп payload'а запрещён. Три маршрута (env освобождается на каждом; payload — это move из `env->result.error`, а не Result-move: value-типы caller'а и worker'а могут отличаться):

- **join в try** — переиспользуется маркерный механизм throw-сайтов: `if (!env->result.ok) { <слот> = (Result…){.ok=false, .error=env->result.error}; free(env); goto _catch_K; } free(env);`. Слот — bind-слот последнего throws-await'а try, синтезированный локальный `Result_void_<Cls> _try_err_K` или union-слот try (класс spawn'а repack'ается по общим правилам Union-модели: single → union слот — `{.tag, ._i}`; класс вне слота — E415). Catch-бинд читает payload слота, arm-end освобождает.
- **join вне try в throws-функции** — autopropagate: `self->_result = (Result…){.ok=false, .error=env->result.error}; free(env);` с раскруткой (`goto _cleanup` / `_done=true; return`). Класс spawn'а обязан входить в `throws`-множество функции — иначе E415 (payload не может переехать в чужой Result); union `throws` функции получает single→union repack `{.tag = _Err_Cls, ._i = env->result.error}`.
- **join вне try в не-throws функции** — E415: ошибка была бы уничтожена, не попав к caller'у. Наблюдай через try/catch или объяви функцию `throws T`.

Тип-порядок: typedef'ы `Result_void_T` и env-структуры эмитятся в один sink (`topLevel`, рядом со state-структурой) — env ссылается на Result, и в throws-функции секции не должны расходиться (раньше env через typedefs-секцию вставал раньше своего же Result — невалидный C, #355 п.13).

**Worker — полноценная throws-функция (#355, п.6).** Тело worker'а компилируется с контрактом `throws T`: любые `throw` — не только top-level, но и вложенные в `if`/`while` — идут штатным throws-путём (payload в Result, а не глобальный `tsc_throw`-abort, который для классов даже не компилировался), а `helper()?` из worker'а — обычное `?`-распространение (раньше E415 «function does not declare throws»). Каждый throws-выход переписывается в канал worker'а: `return (Result_…){…};` → `env->result = (Result_…){…}; return NULL;`. Хвост после top-level `throw` не эмитится (#354); happy-завершение без throw пишет маркер `env->result = (Result_…){.ok = true}` — env аллоцируется malloc'ом без обнуления, без маркера join прочитал бы мусор. Чужой класс (`throw new OtherErr` в `spawn throws AppError`) — E415 по общему контракту класса throw.

**Захват локальных переменных async-функции (#358).** Параметры и промоученные локалы async-функции (живущие в `self->`) капчурятся в env worker'а по общим правилам spawn (#298 s2: module-scope глобалы по-прежнему не капчурятся — прямой файл-scope доступ). Механика: сбор free-var'ов идёт в scan-фазе, когда реальный scope ещё пуст, поэтому идентификаторы разрешаются через карту `_preScanTypes` (параметры + локалы в порядке обхода); такие захваты помечаются `selfField` и на call-site инициализируются из `self->name`. Inlined-консты (`const n = 41`) не попадают в env — worker резолвит их в литералы через транзиентный selfCtx с картой `inlined` (у них нет поля в state-структуре, `self->n` не существует). Владение String-буферами: копия `env->cap = self->cap` шарит буфер с полем фрейма — на call-site эмитится `tsc_string_retain` для самой String и каждого String-поля value-класса по путям (`env->cap.f`, `env->cap.a.b`), release — там, где env умирает: конец worker'а для не-throws spawn, оба выхода join'а (error- и happy-ветка) для throws. Non-const указательные захваты (`Arc<T>`, `@heap new`, `Mut<T>` → `T *`) — E418: shallow-копия указателя оставила бы worker на освобождённой аллокации; проверка по ctype закрывает и sync-контекст, и async scan-фазу, где sym-lookup недоступен. Мёртвая machinery `extraPollParams` (свободные переменные spawn как доп. параметры poll-функции, которым никто не передавал аргументы) удалена — любой её непустой набор означал BAD-C.

### 7.9 `new` Arc/@heap-класса в async-функции (#374d)

Промоученная VarDecl с `new` в теле async-функции — честная аллокация в поле state-структуры (раньше generic-путь эмитил `(Node *){0}` — нулевой указатель без аллокации, dot-доступ вместо arrow, ownership молча терялся):

- `const n: Arc<T> = new T()` / `const n = new Arc<T>()` — `self->n = tsc_arc_alloc(sizeof(T));` + полевые дефолты (`ptr->f = …`), доступ через `->`, `_cleanup` релизит: `X_free(self->n)` (классы со string-полями) + `tsc_arc_release(self->n)`, оба под NULL-guard — `tsc_arc_release`/`X_free` не NULL-safe, а state-структура стартует обнулённой. Re-declaration в цикле — drop-on-overwrite (#433): NULL-guarded `X_free(self->n)` + `tsc_arc_release(self->n)` перед новой аллокацией, той же формой что `_cleanup`.
- `const h = new HHeapClass()` (@heap-класс) — temp `_heap_N` (malloc + ctor pre-lines) сохраняется в `self->h`, `_cleanup` зовёт `HHeapClass_free(self->h)` + `tsc_free(self->h)` под NULL-guard (#394 Ф3: единая drop-функция X_free; класс без owned-полей — только `tsc_free`). Re-declaration в цикле — drop-on-overwrite через ту же death-policy (`_heapDeathDrop`) под NULL-guard (#433).
- `return n;` / `return h;` — move-out: поле зануляется (`self->n = NULL;`) до записи результата, чтобы `_cleanup` не сделал второй release/free — перемещённой ссылкой владеет caller.
- Границы: Arc/@heap **параметры** async-функции не освобождаются (callee не владеет); await-источники (`const r = await makeArc()`) живут по контракту слота await, а не `_cleanup`-поля — освобождение на стороне полученного значения.

### Почему так

Async-функция — это state machine с неопределённым временем жизни. Переменные переживают `await` и должны быть независимыми владельцами данных. Retain-on-capture для строк — минимальная цена за безопасность: на embedded это no-op, на desktop — один increment. Централизованный cleanup через `goto _cleanup` исключает утечки и минимизирует ROM.
