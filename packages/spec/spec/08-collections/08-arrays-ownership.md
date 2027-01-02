# 08 — Массивы: ownership и семантика присваивания

> Spec status: verified · 2026-12-18 · #386, #394 Ф2, #405, #408, #411, #412, #415, #422

Массивы — **move semantics**, как классы. Присваивание передаёт ownership, оригинал обнуляется.

### Обычные переменные

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `let b = a` | Move + zero-out + перенос cleanup | `Array_i32 b = a; a = (Array_i32){0};` |
| `let b: T[] = a` | Move + zero-out + перенос cleanup | `Array_i32 b = a; a = (Array_i32){0};` |
| `const b = a` | Move (C-const НЕ ставится — массив interior-mutable, `b.push()` легален как в TS) | `Array_i32 b = a; a = (Array_i32){0};` |
| `b = a` (reassign) | Move + zero-out + перенос cleanup | `b = a; a = (Array_i32){0};` |
| источник `const a` | default: `E003` (cannot move out of const); strict: `W008` + zero-out (zeroable — interior-mutable) | — |

После move `a` обнуляется, доступ к `a` — ошибка компиляции (`E002: use after move`).

**Interior-mutable suppression — для всех managed-array ctype (#466).** Подавление
C-const на `const`-декларациях срабатывает по резолвнутому ctype: массив
замыканий в любой записи — `(() => i32)[]` и `Array<() => i32>` — резолвится в
`Array_tsc_closure`, поэтому `const fns: (() => i32)[]` не получает
квалификатор, `fns.push(...)` легален (раньше bracket-аннотация резолвилась в
голый `tsc_closure` и promoted `static const` уходил в rodata — push
сегфолтил). Параметр с такой аннотацией — обычный by-value массиво-параметр,
паритет с `Array_i32`. Подробности и свидетели — [06-closures.md](../06-functions/06-closures.md).

**Перенос cleanup (#360).** Вместе с ownership к `b` переходит и регистрация
`tsc_array_free_T(&a)` → `tsc_array_free_T(&b)` (рамка объявления `b`): выход
из scope освобождает payload ровно один раз. Источник без регистрации —
заёмное view (`ref_`/`Tuple_`) — не создаёт её и у назначения.

**Литералы — всегда heap (#394 Ф2).** Любой owning-литерал `[1, 2, 3]` кладёт
элементы в heap-буфер прямо при объявлении (`_lit_N` staging-буфер →
`_tsc_arr_data_alloc` + `memcpy`), регистрируется cleanup. Инвариант runtime:
**`capacity > 0 ⇒ data в heap`** — free-макрос освобождает `data` только при
`capacity > 0`, `push` делает `realloc` при `length >= capacity`; статический
или стековый буфер с `capacity > 0` сломал бы оба пути (UB). Исторический
pre-scan «heapify только если в блоке есть push» (#360) упразднён — heap-стор
стоит всегда, предсказуемо и без анализа потока. То же правило для
конструкторов-владельцев: `Array.of(...)`, `Object.keys(o)`, литералы в
expression-позиции (внутри async — через statement-free helper
`_arrlit_N()`, см. [10-async-ownership.md](../10-async/10-async-ownership.md)). Источники
`capacity = 0` остались только у невладеющих range-view `a[b..c]` и слотов
`await Promise.all(...)` — и те и другие не растут: рост-мутаторы на них —
`error[E426]` (#422, см. ниже). Метод `.slice()` сюда не входит — это owned
deep-копия (malloc + memcpy, `capacity = n`, для строк — `tsc_string_retain`
каждого элемента), её результат — обычный владеющий массив.

Заёмные view (`Object.values(o)` → `Array_ref_T`, `Tuple_*_ref_*`) — исключение:
их стор стековый/inline, cleanup не регистрируется, владения нет.

### Передача в функцию

By-value параметр-массив (`param: T[]`) — **owned-локаль callee**, зеркало
правила value-классов #355: у callee есть все точки смерти, у caller'а их нет.

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `foo(a)` (param: `T[]`) | Move: callee владеет параметром, освобождает на каждом выходе (`return`/конец тела); `return a;` подавляет free параметра — ownership уходит вызывающему. Caller затирает именованный источник post-stmt; чтение `a` после вызова — `E002` | callee: `tsc_array_free_T(&arr)` на выходах; caller: `foo(a); a = (Array_T){0};` |
| `foo(o.arr)` — массив-поле как аргумент | ❌ `E007: cannot move out of field` (как `let b = o.arr` вне владельца) — владелец-класс не может отдать поле by-value | — |
| `foo(arr2[0])` — элемент-массив как аргумент (`arr2: Inner[][]`) | ❌ `E009: cannot move out of array by index` — перенос owned payload из элемента | — |
| источник `const a` | ❌ `E003: cannot move out of const` | — |
| `foo(a.slice())` / `foo(a.clone())` | ✅ escape-hatch: новый owning-массив, callee его освобождает | heap-стор + free у callee |

```typescript
function sum(arr: number[]): number { ... }   // arr — owned callee
let data = [1, 2, 3];
sum(data);
console.log(data.length);  // ❌ E002: use after move
```

```c
double sum_Array_f64(Array_f64 arr) {          // owned-локаль callee
    ...
    tsc_array_free_f64(&arr);                  // на каждом выходе, кроме return arr
}
Array_f64 data = ...;
sum_Array_f64(data);
data = (Array_f64){0};                          // caller zero-out post-stmt
```

Литерал/rvalue-аргумент (`foo([1, 2, 3])`) — heap-времянка, callee её
освобождает; caller не имеет слота и не затирает ничего. Владение
перешло ровно один раз, single free сохранён во всех ветках.

### Результат вызова — owning-массив (#394 Ф2)

Любой вызов, чей тип — by-value `Array_T` (`return` из пользовательской
функции, `.clone()`, `Array.from`, `Object.keys`, `.splice()`,
`.toReversed()`, `.flat()`, `encodeUtf8`, `i2c.read`, …), даёт назначению
точку смерти: слот-приёмник получает cleanup `tsc_array_free_T` на выходе из
scope. Правило структурное — по inferred-типу вызова, а не по списку имён
builtin-аллокаторов (пользовательские `function make(): i32[]` раньше
утекали молча).

**Заёмные view — исключение** (cleanup не ставится, стор стековый/inline):
элемент-тип `ref_*` (`Object.values(o)` → `Array_ref_T`) и `Tuple_*_ref_*`
(`Object.entries`-подобные) — те же формы, что inferred-декларации уже
пропускают: данные указывают в источник, владения нет.

**Кавеят глобального/программного времени жизни.** Глобальный слот
`let g = makeArr()` живёт до конца программы; cleanup эмитится как обычно
(в `main`/atexit-зону), `g = makeArr()` повторно сначала освобождает старый
payload. Если массив переживает вызов `main` (runtime-статическое
использование) — возвращайте `.slice()`-копию или держите `Ref`.

**Возврат из callee.** `return a;` на параметре-массиве подавляет его free
(ownership уходит вызывающему); `return xs[0]` / `return this.arr` — `E009` /
`E007` (см. выше).

### Ref\<T\> / Mut\<T\>

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `const b: Ref<number[]> = a` | Immutable borrow всей коллекции | `const Array_f64 *b = &a;` + borrow tracking |
| `const b: Mut<number[]> = a` | Mutable borrow всей коллекции | `Array_f64 *b = &a;` + borrow tracking |

Borrow на коллекцию **блокирует мутацию** (`push`, `pop`, `remove`) пока borrow жив. Borrow отпускается при выходе из scope.

### Arc\<T\> / Weak\<T\>

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `const b: Arc<i32[]> = a` | **Ошибка** — `a` не является `Arc<T>` | Нельзя создать Arc из owned |
| `const b: Weak<i32[]> = a` | **Ошибка** — `a` не является `Arc<T>` | Weak только из Arc |

### Borrow из массива

`arr[i]` для сложных типов — только borrow (`Ref<T>`), move по индексу запрещён:

```typescript
const u: Ref<User> = users[0];     // ✅ borrow
const u = users[0];                // ❌ E009: cannot move out of array by index
const u = users.remove(0);         // ✅ move + удаление из массива
```

`arr[i]` для примитивов — copy (возвращает значение, не borrow):

```typescript
const val = arr[0];  // ✅ copy (i32 — примитив)
```

`arr[i]` для строк — copy (возвращает String struct, implicit ARC):

```typescript
const s = arr[0];  // ✅ ARC Copy (string → String struct in C)
```

`arr[i]` для **вложенных массивов** (`xs: Inner[][]` — элемент `Array_Inner`, owned payload) — как owned-класс: move по индексу запрещён (#384 A3). Исключение «тривиально копируем» не действует — `Array_Y`-элемент всегда владеет backing store:

```typescript
let arr2: Inner[][] = [[new Inner("bolt")]];
const b = arr2[0];                                  // ❌ E009: cannot move out of array by index
function first(xs: Inner[][]): Inner[] { return xs[0]; }   // ❌ E009 — return-позиция
const b = arr2[0].clone();                          // ✅ deep copy (элементы реализуют Clone)
```

Возврат `xs[0]` звучал бы как «callee отдал payload, но его scope-cleanup всё равно освободит backing store» — возвращённый handle указывал бы в освобождённую память; поэтому return-позиция для элемента-массива — `E009` (зеркало правила `return this.arr` → `E007` для массив-полей, см. [07-classes-ownership.md](../07-classes/07-classes-ownership.md)).

`Array<Ref<T>>`-элементы — исключение: элемент является заимствованием (`ref_`-указатель как значение), копия по индексу легальна.

Массив-поля (`o.arr: Inner[]`) в move-позициях следуют правилам полей классов: `let b = o.arr` при `let`-владельце — move + `memset(&o.arr, 0, sizeof(Array_Inner))` + cleanup-регистрация получателя (`tsc_array_free_Inner(&b)` в scope выхода); `return this.arr` / `let b = param.arr` — `E007`; чтение после move — `E006` (#384 A3, детали — [07-classes-ownership.md](../07-classes/07-classes-ownership.md)).

### Push во вложенный слот: `dst.push(v)` при `dst: T[][]` (#452)

Слот-элемент вложенного массива хранит внутренний `Array_T` **по значению** —
push-макрос (`Array_T _v_ = (arg)`) переносит всю структуру. Эмиттеры
гарантируются push-сайтом: `tsc_array_push_Array_T` (чистый move, без retains —
массивы не классы) и `tsc_array_free_Array_T` (рекурсивный static inline-хелпер
#394: внешний стор освобождает каждый внутренний, внутренний каскадно — свои
элементы). Источник диктует семантику — зеркало «Передачи в функцию»:

| Источник | Семантика | C-вывод |
|----------|-----------|---------|
| `dst.push(local)` — `let` Ident | ✅ Move: push-макрос копирует структуру, источник затирается post-stmt; чтение после — `E002` | `tsc_array_push_Array_Inner(&dst, local); local = (Array_Inner){0};` |
| `dst.push(c)` — `const` Ident | ❌ `E003` (strict: `W008` + zero-out) — тот же контракт, что move-decl #360 | — |
| `dst.push(src[0])` — Index | ❌ `E009: cannot move out of array by index` — копия структуры оставила бы один backing store у `src` и `dst` (double free) | — |
| `dst.push(box.arr)` — Member | ❌ `E007: cannot move out of field` — контракт #384: cleanup владельца-класса освободил бы скопированный payload | — |
| fresh RHS (`dst.push([new Inner("x")])`, `.slice()`/`.clone()`) | ✅ escape-hatch: новый owning-массив | литерал/clone темпом, move в слот |

```typescript
let local: Inner[] = [new Inner("y")];
let dst: Inner[][] = [];
dst.push(local);                 // ✅ move: dst владеет элементом
console.log(local.length);       // ❌ E002: use after move
dst.push(local /* const */);     // ❌ E003 (источник const)
dst.push(src[0]);                // ❌ E009 (src: Inner[][])
dst.push(box.arr);               // ❌ E007
```

До #452 Index/Member-источники молча эмитили вызов несуществующего
`tsc_array_push_Array_Inner` (invalid C), а легальный Ident-источник не имел
эмиттера вовсе; `const`-источник проходил без zero-out (double free).
Гейт стоит только на `Array_`-слотах: плоский класс-элемент
(`xs.push(src2[0])`, `xs: Inner[]`) — звуковая retain-копия — компилируется
как раньше.

### Запись в элемент: `arr[i] = v` (#404)

Вся запись во владеющий массив (Ident-база `arr[i]` и Member-база `obj.arr[i]`, все типы
элементов) перехватывается одним кодген-путём и эмитится через макрос
`tsc_array_set_checked_<T>(arr, idx, val)` — зеркально `tsc_array_get_checked_<T>` для чтения:

```c
// пример для Array_string (POD-элементы — без строки release):
{ String _tsc_tmp = <rhs>; tsc_array_set_checked_string(&arr, <idx>, _tsc_tmp); }

#define tsc_array_set_checked_string(arr, idx, val) do { \
    Array_string *_a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0 || (size_t)_i_ > _a_->length || (size_t)_i_ >= _a_->capacity) { \
        fprintf(stderr, "panic[E405]: array index %d out of bounds for write (length %u, capacity %u)\n", \
                _i_, (unsigned)_a_->length, (unsigned)_a_->capacity); exit(1); } \
    String _v_ = (val); \
    if ((size_t)_i_ < _a_->length) { tsc_string_release(_a_->data[_i_]); } \
    _a_->data[_i_] = _v_; \
    if ((size_t)_i_ == _a_->length) _a_->length++; \
} while(0)
```

Ownership-контракт:

- **RHS в темп, макрос забирает владение.** RHS вычисляется в `{ T _tsc_tmp = <rhs>; ... }`
  под `_expectedType` типа элемента (литералы скалируются, decimal-базы текут как в обычном присваивании).
- **Borrow-RHS получает retain, свежий — нет** (контракт #396): `arr[0] = arr[1]` / `arr[0] = s`
  (Ident/Member/Index) — `tsc_string_retain(_tsc_tmp)` (или `_classRetainCalls` для value-class
  полей), литерал/конкат/вызов — уже owned, retain бы утёк (rc 1→2). Самоприсваивание
  `arr[0] = arr[0]` безопасно: retain до release внутри макроса.
- **Release старого элемента — по типу, зеркально free-макросу:** `String` →
  `tsc_string_release`, value-class → `X_free(&slot)`, `@heap` → `if (slot) { X_free(slot); tsc_free(slot); }`,
  вложенный массив → внутренний free-каскад, `tsc_unknown`/closure → drop/`tsc_env_release`,
  POD — ничего. Релиз происходит только на replace (`i < length`): fill-вперёд (`i == length`)
  в неинициализированный слот не релизит мусор.
- **Cleanup-якорь:** первая запись элементов регистрирует `tsc_array_free_<T>(&arr)` в рамке
  объявления (дедуп; глобалы/static/параметры пропускаются — у них владение уже учтено, #394 Ф2).
  Member-база не регистрирует ничего: payload поля освобождает `X_free` владельца.
  Любая запись убивает `arraySize` (compile-time знание длины).
- **Заём-приёмники** (range-view `a[b..c]`, Promise.all-слот — `capacity = 0`, рост уже E426)
  пишутся через вариант `tsc_array_set_len_checked_<T>`: граница записи — `length`
  (append-ветки нет — роста не существует), release-old семантика та же, store ложится в элемент
  source-массива (#442). Прямая форма `a[1..][0] = v` (view без переменной) излучает
  типизированный compound literal `(Array_T){...}` в аргументе макроса. Заём НЕ регистрирует
  cleanup — payload принадлежит source и освобождается его собственным сайтом смерти
  (двойная регистрация делала бы release чужих элементов для String/класс-элементов).
- **Async-кадр** (#441): переменная, продвинутая в state-кадр (`_selfCtx.promoted`),
  в poll-теле квалифицируется `self->` — включая приёмник записи: `self->r` вместо голого `r`
  (голое имя вне poll-функции — invalid C). Освобождение такой переменной — только `_cleanup`
  poll'а из `arrayFields`; элементная запись её не регистрирует (двойной free + invalid C).
- **`a[a.length] = v`** (структурное совпадение индекса с `.length` того же массива) — push-макрос
  для всех типов элементов; W017 (#352) для динамического String-RHS сохранён в обеих ветках
  (replace и append) — предупреждение «transient string store» жило в старой String Index-ветке.
- **Обход перехватчика** (падает в общий путь): by-Ref массив-параметр (`Array_T *`),
  fixed-массив `T[N]`, mixed-arm ternary String RHS (`cond ? borrow : fresh` — специализированная
  ветка #396, replace-only).

До #404 запись падала в «голые слоты» (`&(arr.data[i])` для String/классов, `arr.data[i] = v`
для POD): length не рос (элемент невидим для free-цикла — тихая утечка), первый законный replace
релизил неинициализированный мусор (create-макросы аллоцируют без зануления), запись за
capacity проходила молча (переполнение буфера), а `a[a.length] = v` на string-массиве
перехватывался String-веткой присваивания раньше push-пути — элемент терялся.

Вдобавок `_tsc_arr_data_alloc` (desktop) зануляет аллоцированный стор: `new T[n]` рождается
с length == n над неинициализированными слотами, и первый replace-путь больше не зависит от
удачи (нулевые `String`/поля классов = безопасные default-значения; emission-уровень `new T[n]`
сам эмитит `memset`, runtime-зануление — defense-in-depth). Embedded сохраняет zero-cost
макрос: статические пули нулевые от рождения.

### Присваивание в массив-поле (#386)

`o.arr = rhs` — присваивание в owned-массив-поле (`o` — локальный `Ident`, включая `this` в конструкторе/методе — рендерится как `self.items` / `self->items`). Инвариант: после любого такого присваивания payload поля — **heap-аллокация или нули** (free-макрос null/zero-safe, `Box_free` каскадом освобождает поле без условий). Прежний payload освобождается **до** записи нового (`tsc_array_free_Inner(&o.arr);` — free-макрос безопасен и для `{0}`-слота).

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `o.arr = [new Inner("bolt")]` | Heapify литерала: стековый `_lit_N` → `_tsc_xmalloc` + `memcpy` | `tsc_array_free_Inner(&o.arr); Inner _lit_0[] = {...}; Inner *_d_1 = _tsc_xmalloc(...); memcpy(...); o.arr = (Array_Inner){.data = _d_1, .length = N, .capacity = N};` |
| `o.arr = []` / зануление | Нулевой handle | `tsc_array_free_Inner(&o.arr); o.arr = (Array_Inner){0};` |
| `o.arr = new Inner[3]` | Heap + zero-init | `Inner *_d_0 = _tsc_xmalloc(3 * sizeof(Inner)); memset(_d_0, 0, ...); tsc_array_free_Inner(&o.arr); o.arr = (Array_Inner){.data = _d_0, .length = 3, .capacity = 3};` |
| `o.arr = a` (`a: let`, heap-источник) | **Move**: handle переносится, источник затирается | `tsc_array_free_Inner(&o.arr); o.arr = a; a = (Array_Inner){0};` |
| `o.arr = a` (`a` — стек-литерал) | Heapify-копия: payload копируется в heap, источник затирается | `tsc_array_free_Inner(&o.arr); Inner *_d_1 = _tsc_xmalloc(a.length * ...); memcpy(_d_1, a.data, ...); o.arr = (Array_Inner){.data = _d_1, ...}; a = (Array_Inner){0};` |
| `o.arr = a` / `this.arr = a` (`a` — параметр-массив функции/метода, включая конструктор) | Heapify-копия с retain (#394 Ф2): параметр — owned-локаль callee и умирает на выходе (`tsc_array_free_T(&a)`), поэтому поле получает собственную копию с retain — free параметра в конце отпускает оригиналы, double free нет; в теле функции `a` читаемо до выхода | `tsc_array_free_Inner(&o.arr); Inner *_d_1 = _tsc_xmalloc(a.length * ...); memcpy(_d_1, a.data, ...); for (size_t _ri_ = 0; ...) tsc_string_retain(_d_1[_ri_].tag); o.arr = (Array_Inner){.data = _d_1, .length = a.length, .capacity = a.length};` — retain-цикл по контракту push-макроса (String-элементы и String-слоты классов; примитивы — без цикла) |
| `o.arr = a` (`a: const`) | ❌ `E003` / strict: ⚠️ `W008` + move | как move из const-источника |
| чтение `a` после `o.arr = a` | ❌ `E002: use of moved value` | — |
| `o.arr = xs[0]` (`xs: Inner[][]`) | ❌ `E009: cannot move out of array by index` | — |
| `o.arr = a.clone()` / вызов | Transfer: свежий payload от callee, free старого | `tsc_array_free_Inner(&o.arr); o.arr = tsc_array_clone_Inner(&a);` |
| `o.arr.push(x)` | Push в поле — elemType из типа поля (не падает в i32-макрос) | `tsc_array_push_Inner(&o.arr, ...);` |

Литералы и `new T[n]` в поле обрабатываются и в инициализации по умолчанию (`arr: Inner[] = [new Inner("d")]` — heapify в конструкторе), и в теле конструктора (`this.arr = [...]`), и в присваивании после создания. Параметр-массив в конструкторе (`constructor(a: Inner[]) { this.arr = a; }`) — та же heapify-копия с retain (строка таблицы выше): раньше это был молчаливый перенос handle параметра в поле — краш на стек-литерале (`free()` стековой памяти) и double free на heap-аргументе. Generic-инстанциации (`Tree_i32`) регистрируются в таблице классов компилятора наравне с обычными.

**Каскадный free-макрос для самоссылочных полей (#388 баг 2, #390).** Free-макрос массива с элементом-классом каскадный — `X_free(&_a_->data[_i_])` per element, затем backing store. Самоссылочное поле (`Node { tag: string; kids: Node[] }`) обеспечивало макрос в момент, когда `Node_free` ещё эмитится (`_classFreeFn` не установлен) — макрос уходил в raw-форму (только `free(data)`) и строки элементов утекали. Теперь `_ensureClassFree` держит стек эмитящихся классов: макрос, обеспеченный для элемента из этого стека, ссылается на детерминированное имя `X_free` до его определения (макросы разворачиваются в точке использования, которая ниже обоих). Плюс два контракта на порядок:

- **Класс-элемент, объявленный ПОЗЖЕ ссылающегося класса (#390).** Регистрация класса и вычисление его ресурсности — разные вещи: `_classFreeFn` ленив, и первый же ensure free-макроса мог спросить элемент-класс раньше, чем кто-либо обеспечил его `_free` (`class Box { kids: Item[]; }` до `class Item { name: string; }` → raw-макрос, строки элементов утекали). `_ensureArrayFreeMacro` сам обеспечивает `_ensureClassFree` элемента до выбора формы макроса (nested-first: `_free` элемента эмитится выше использующей функции). Порядок объявления классов в исходнике на форму макроса не влияет; элемент без ресурсов оставляет макрос raw (корректно — освобождать нечего).
- **Взаимные циклы (`A { bs: B[] }` + `B { as: A[] }`).** Каскадный макрос, ссылающийся на `_free`, которое ещё пишется (класс на стеке `_classFreeStack` глубже текущей эмиссии), получает forward-прототип `static void X_free(X *);` перед первой использующей функцией — иначе тело ниже определения = implicit declaration. Самоссылочный случай (`Node { kids: Node[] }`) рекурсивен в собственном теле и прототипа не требует.

### Вложенные массивы (#394)

`Array<T[]>` владеет каждым внутренним массивом: free-каскада рекурсивна — внешний
free освобождает каждый внутренний через его собственный хелпер (который каскадит
в элементы), затем backing store. Внешний free — `static inline` **функция**, не
макрос: макрос-в-макросе переобъявил бы `_a_` во вложенном `do/while` и дал бы
невалидный C. Функцию нельзя «захватить» — любая глубина вложенности безопасна.

```c
// Array_i32[] → outer free (class elements free through X_free, see 04):
static inline void tsc_array_free_Array_i32(Array_Array_i32 *_arr_) {
    if (_arr_->data) {
        for (size_t _i_ = 0; _i_ < _arr_->length; _i_++)
            tsc_array_free_i32(&_arr_->data[_i_]);
        if (_arr_->capacity > 0) _tsc_arr_data_free(_arr_->data);
    }
    _arr_->data = NULL; _arr_->length = 0; _arr_->capacity = 0;
}
```

Если внутренний хелпер — макрос, зовущий `X_free` класса-элемента, перед
`static inline`-функцией эмитится forward-декларация `static void X_free(X *);`:
fwd-секция стоит выше определения `X_free`, а C запрещает вызов необъявленной
функции (макрос разворачивается в теле inline-функции, не в точке ниже
определений). Имя детерминировано, функция гарантированно эмитится — массив-поле
само по себе ресурс (#388 контракт mid-emission).

### Массивы строк

`Array<string>` — при уничтожении массива освобождается каждая строка через `tsc_array_free_string` (макрос, принимает `Array_string *`):

```c
// runtime macro (simplified):
#define tsc_array_free_string(arr) do { \
    Array_string *_a_ = (arr); \
    for (size_t _i_ = 0; _i_ < _a_->length; _i_++) \
        tsc_string_release(_a_->data[_i_]); \
    free(_a_->data); \
    _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; \
} while(0)
```

### Массивы @heap-классов (#361)

`Array<X>`, где `X` — `@heap`-класс, хранит **указатели** на heap-аллокации. Каноническая
пара имён: `Array_X` (голое имя класса, без pointer-манглинга) + C-тип элемента `X *`:

```typescript
@heap class Node { val: i32; constructor(v: i32) { this.val = v; } }
let arr = new Array<Node>(0);       // или: Node[] = [], или литерал [new Node(1)]
arr.push(new Node(1));              // push = transfer ownership
console.log(arr[0].val.toString()); // индексация → X * → доступ через ->
```

```c
typedef struct { Node **data; size_t length; size_t capacity; } Array_Node;
Node *_heap_0 = (Node *)tsc_malloc(sizeof(Node)); *_heap_0 = Node_new(1);
tsc_array_push_Node(&arr, _heap_0);           // одна эмиссия аргумента-New
int32_t v = arr.data[0]->val;                 // элементы — указатели
tsc_array_free_Node(&arr);                    // cleanup массива
```

**Однократное вычисление аргумента (#408).** Контракт «одна эмиссия аргумента-New»
(#361) распространяется на **любой** push с одним аргументом: `argsToC` — единственный
сайт вычисления аргумента (темпы попадают в `lines` ровно один раз), push-кейс реюзит
уже вычисленную форму вместо ре-эмита выражения. Раньше fresh-строковый аргумент
(`a.push(mk("a"))`) темпировался в `_arg_N` с post-stmt release, а push-ре-эммит
вызывал выражение второй раз — функция с побочным эффектом выполнялась дважды
(счётчики сбалансированы, лик-зонд молчал). В move-режиме temp-владелец не получает
post-stmt release: элементом владеет массив (освобождает `tsc_array_free_T`).
Заёмные идентификаторы и литералы идут без темпов; multi-arg push (включая
spread-форму #415) вычисляет позиционные аргументы сам — тем же контрактом
на элемент; spread-сегменты разворачиваются отдельным путём (ниже).

**Заёмная heap-строка клонируется (#411).** Push-макрос структурно копирует аргумент
(`String _v_ = (arg)`). Для **fresh** RHS (temp move-режима #408) копия и есть
передача единственной ссылки — баланс соблюдён. Но заёмный lvalue (`a.push(s)`,
`a.push(o.name)`, `a.push(b[0])`) разделял `_refcount`-ячейку с источником:
`tsc_array_free_T` и release источника декрементировали одну ячейку дважды
(rc 1→0 → free → UAF-декремент освобождённой памяти). Заём оборачивается в
`tsc_string_clone(...)` (value-retain, тот же контракт, что #298 closure-env и
#405 Arc-retain): владение делится — источник сохраняет свою ставку, элемент
владеет своей. Литералы — rodata (`_refcount == NULL`), clone был бы no-op шумом —
не оборачиваются; AVR: `tsc_string_retain` no-op, форма C общая для таргетов.
Виды заёма — Ident/Member/Index; с #412 гейт per-item (клонируется каждый
заёмный аргумент multi-arg push); spread-элементы клонируются per-element
внутри цикла разворота (#415).

**Multi-arg push хранит каждый аргумент (#412).** `a.push(x, y, z)` — валидный TS
(`Array.prototype.push(...items)`), но push-кейс эмитил один макрос для `args[0]` и
молча отбрасывал остальные (`a.length` рос на 1). Push-макрос — стейтмент
(`do {} while(0)`, без значения), поэтому N>1 аргументов эмитятся цепочкой: пуши
1..N−1 уходят в `lines`, последний — возвращаемое выражение (стейтмент-эмиттер
дописывает `;`). Каждый аргумент вычисляется ровно один раз — один `argsToC`-вызов
на аргумент в move-режиме (контракт #408 на элемент: fresh-темп отдаёт единственную
ссылку массиву); общий pre-eval для этой формы пропускается (иначе — мёртвые темпы
и побочные эффекты, которые цепочка не использует). Порядок вычисления: аргумент
вычисляется непосредственно перед своим пушем, поэтому поздний аргумент видит пуши
предыдущих (JS вычисляет все items до пушей; заморозка каждого аргумента в темп
обложила бы распространённый случай — задокументированное расхождение). Per-item
контракты: заёмная строка клонируется (#411, на каждый аргумент), Ident-источник
класс-элемента помечается moved и затирается (`E002`/`E003` на каждый аргумент —
`a.push(p, p)` ошибка), Arc-retain и closure-env retain — на каждый Ident-аргумент.
Zero-arg `a.push()` — no-op: эмитится `(${objC}).length` (JS: возвращает длину,
ничего не сохраняя; раньше ложился фантомный элемент `0`).

**Spread-push разворачивается в runtime-цикл (#415).** `a.push(x, ...b, y)` —
валидный TS (`Array.prototype.push(...items)`), но до #415 spread-форма молча
отбрасывала всё после первого аргумента, а одиночный `a.push(...b)` пихал
array-структуру как один элемент (невалидный C). Теперь позиционные аргументы
идут контрактом #412 (move, per-item гейты), а каждый spread-сегмент эмитится
на своём месте в порядке аргументов:
```c
tsc_array_push_i32(&a, x);                       // позиционные — как раньше
for (size_t _spi_0 = 0; _spi_0 < b.length; _spi_0++)
    tsc_array_push_i32(&a, b.data[_spi_0]);      // поэлементная копия
tsc_array_push_i32(&a, y);
```
Spread **копирует** элементы (тот же контракт, что spread литералов) — source
жив, move-семантика на spread не применяется. Владение per-element по типу
элемента: строка — `tsc_string_clone` (value-retain, rodata-безопасно),
value-класс — per-field retains (`_classRetainCalls`), Arc-элемент —
`tsc_arc_retain`, closure — `tsc_env_retain`; примитивы копируются значением.
Динамический источник (вызов, поле, индекс) вычисляется **один раз** в темп
`Array_T _spread_N` (JS вычисляет spread-источник однократно); Ident-handle
используется напрямую. Тип элементов источника обязан совпадать с типом
элементов приёмника — цикл копирует слоты напрямую, неявных конверсий нет:
`a: i32[]`, `b: f64[]`, `a.push(...b)` → `error[E425]`. Возвращаемое
значение: последний позиционный пуш остаётся возвращаемым выражением; если
последний сегмент — spread (или позиционных нет), возвращается длина
приёмника после всех пушей (JS-семантика возврата `push`, тот же контракт,
что у zero-arg).

**Рост только у владельца `data` (#422).** Все рост-мутаторы (`push`,
`unshift`, `splice` с вставкой, `resize`, `reallocate` и идиома
`a[a.length] = v`) зовут `_tsc_arr_data_realloc` на `data`-указателе
приёмника. Приёмники, не владеющие хранилищем — `@static` BSS-буфер,
range-view `a[b..c]` (`data = src + start`, `capacity = 0`), слот
`await Promise.all(...)` (хранилище — поле state machine) — дают
`error[E426]` на компиляции вместо realloc чужой памяти (UB). Провенанс
в ref-структуре символа: `_isStaticArray` для `@static`, `initNode`
(`RangeIndex` / `Call` Promise.all) для переменных, `_borrowedData` для
chain-темпов и слотов Promise.all; RangeIndex-приёмник проверяется сам по
себе. Нерастущие операции (`a[i] = v`, `fill`, `sort`, `reverse`, `pop`)
на этих приёмниках легальны. Метод `.slice()` — owned deep-копия, растить
его результат можно.

**Порядок объявления не влияет на форму (#397).** Пара `Array_X` + `X *` выбирается при
первом resolve аннотации `X[]` — Phase A идёт по порядку объявления, и `@heap`-класс-элемент
может ещё не быть в реестре классов, когда ссылающийся класс уже резолвит своё поле
(`class Box { kids: Item[]; }` раньше `@heap class Item`). Heap-ность и cname на этом этапе
отвечает препроход `_userClassPre` (#359, собирается до Phase A): тайпдеф `Array_Item` сразу
пекётся в pointer-форме `Item **data`, согласованно с макросами push/free и чтениями
`data[i]->f` на use-сайтах. До фикса typedef в этом порядке уходил в value-форму
`Item *data` — push-касты `(Item **)` и `data[i]->f` давали невалидный C.

**Владение и уничтожение.** Массив — единственный владелец каждого элемента. Free-макрос
каскадом освобождает каждый non-NULL элемент (`X_free` — release string-полей, затем
`tsc_free`), затем backing store (owning `capacity > 0` only). NULL-слоты пропускаются —
после move источника его cleanup-guard не деструкторит дважды. Класс-элемент без
owned-полей не имеет `X_free` — макрос эмитит только `tsc_free` (#394 Ф3).

**Push = move.** Push `@heap`-значения передаёт владение массиву: источник помечается
moved (`E002` при дальнейшем использовании), `let`-источник затирается `= NULL`,
`const`-источник — `E003` (default) / `W008` + `= NULL` (strict). Прямой
`arr.push(new X(...))` владеет свежей аллокацией сразу; New-аргумент эмитится один раз.

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `arr.push(new Node(1))` | Массив владеет аллокацией | `Node *_heap_N = ...; tsc_array_push_Node(&arr, _heap_N);` |
| `let n = new Node(1); arr.push(n)` | Move: `n = NULL`, чтение `n` → `E002` | `tsc_array_push_Node(&arr, n); n = NULL;` |
| `const n = ...; arr.push(n)` | default `E003`; strict `W008` + `n = NULL` | — |
| `arr[i].field` | Индексация возвращает `X *` | `arr.data[i]->field` |
| cleanup массива | Каскад по элементам | `tsc_array_free_Node(&arr)` |

Элемент-макросы зовутся по голому имени класса: `tsc_array_create_Node`,
`tsc_array_push_Node`, `tsc_array_free_Node`. `Node_free` генерируется лениво —
при первом упоминании `Array_Node` (release всех string-полей; пустое тело →
нет функции, макрос зовёт только `tsc_free`, #394 Ф3).

**Клонирование (#387).** `arr.clone()` / `structuredClone(arr)` → `tsc_array_clone_Node(&arr)` —
поэлементный `Node_clone(_ca_->data[_ci_])` (heap-форма: свежий `tsc_malloc`-блок на элемент,
см. [04-clone.md](../04-ownership/04-clone.md)). Клон-массив владеет собственными аллокациями;
гейт `implements Clone` действует как обычно (`E025`). Макрос — тоже по голому имени класса.

**Исключение — arc-marked @heap-классы (#416).** Коллапс к голому имени и owning-каскад
`tsc_free` действуют, только если класс нигде не упомянут в `Arc<...>`. Arc-marked
`@heap`-класс не имеет owning-формы вообще: его массивы живут по правилам секции #405
ниже (`Array_Node__`, arc-release free, retain на push заёмного хендла). Гейты в
`_arrayElemIdent`/`_ensureArrayFreeMacro`/set-макросе проверяют arc-маркировку до
heap-ветки — иначе owning-ветка перехватила бы arc-элемент и делала `tsc_free`
по живому refcounted-блоку. Пин-кейс: `04-ownership/arc/arc-class-array`.

### Массивы Arc-хэндлов: `Array<Arc<T>>` / `Arc<T>[]` (#405)

`Arc<T>[]` хранит **указатели на arc-блоки** (`Node *`). Каноническая пара имён отличается
от @heap (#361): @heap-массивы коллапсируют к голому имени класса (`Array_Node`), Arc-массивы
сохраняют pointer-форму в иденте — `cTypeToIdent('Node *')` = `Node__`, поэтому
`Array<Node__>` + C-тип элемента `Node *`:

```typescript
class Node { name: string; constructor(n: string) { this.name = n; } }
let kids: Arc<Node>[] = [];
kids.push(new Node("a"));
let second: Arc<Node> = new Node("b");
kids.push(second);                       // retain — second жив
console.log(kids[0].name);               // ->  чтение
```

```c
typedef struct { Node **data; size_t length; size_t capacity; } Array_Node__;
Node *_tsc_arc_0 = tsc_arc_alloc(sizeof(Node));
*_tsc_arc_0 = Node_new(STR_LIT("a")); _tsc_arc_0->_refcount = 1;
tsc_array_push_Node__(&kids, _tsc_arc_0);                  // fresh new — move rc=1
Node *second = tsc_arc_alloc(sizeof(Node));
*second = Node_new(STR_LIT("b")); second->_refcount = 1;
tsc_array_push_Node__(&kids, (second && tsc_arc_retain(second), second));  // borrow — retain
tsc_out_string(kids.data[0]->name);                        // элементы — указатели
tsc_array_free_Node__(&kids);                              // cleanup: каскад release
```

**Класс-элемент получает refcount-префикс.** `_arcClasses`-препроход помечает класс
ARC'ом по любому TypeRef `Arc<T>`/`Weak<T>` в AST — в том числе вложенному в typeArgs
аннотации поля/локали (`kids: Array<Arc<Node>>`) — класс эммитится с
`int32_t _refcount; int32_t _weakcount;` первыми полями (позиция `refFirst`).

**`_refcount = 1` после ctor-копии.** `tsc_arc_alloc` ставит `p[0] = 1`, но
`*blk = X_new(...)` копирует `{0}`-инициализированный struct целиком — и затирает
префикс. Восстановление `_refcount = 1;` эмитится сразу после каждой такой копии
(все три сайта: локаль `let x: Arc<T> = new T(...)`, поле `o.f = new T(...)`,
push-аргумент `arr.push(new T(...))`). Без него одиночный владелец освобождался
«по счастью» (rc 0 → release → −1 → free), но любой шаринг ронял программу:
retain поднимал счётчик от лжи, ранний release освобождал блок, второй владелец
указывал в освобождённую память.

**Push.** Свежий `new T(...)` — move: блок рождается rc=1 и уходит массиву без
retain. Заёмный Ident-хэндл — NULL-safe retain-обёртка `(x && tsc_arc_retain(x), x)`
(короткое замыкание на NULL; источник сохраняет свою ссылку). New-аргумент в push —
E415 при ctor-аргументах у класса без конструктора, E301 на static-аллокаторе
(ARC требует heap).

**Запись `arr[i] = handle`.** Тот же перехватчик #404 —
`tsc_array_set_checked_Node__`: releaseOld под NULL-гардом
(`if (slot) { X_free(slot); tsc_arc_release(slot); }`), borrow-RHS получает retain,
свежий — нет. `arr[arr.length] = handle` — push-идиома с тем же retain-контрактом.

**Free-каскад.** `tsc_array_free_Node__` по каждому элементу:
`if (data[i]) { Node_free(data[i]); tsc_arc_release(data[i]); }` — `X_free` роняет
owned-ресурсы pointee (строки полей), release — сам блок; затем backing store
(`capacity > 0`). Класс без ресурсов не имеет `X_free` — только release. Владелец-класс
(`Box { kids: Arc<Node>[] }`) освобождает поле тем же макросом из `Box_free`.

**Чтение** `arr[i].field` → `arr.data[i]->field` (элемент — указатель); `arr[i].m()` →
`X_m(arr.data[i], …)` — dispatch резолвит класс из C-типа ресивера (#410): элементы
`Arc`- и heap-массивов — `X *` (вызов через указатель), элементы value-классов — `X`
(по адресу, `X_m(&arr.data[i], …)`). Тот же резолв работает для field-ресиверов
(`h.node.m()` → `X_m(h.node)`) и вывода типа результата вызова в контексте
(`console.log(arr[i].m())` маршрутизируется по реальному return-типу метода).
Ограничение move-методов сохраняется: элемент массива — `E009`, поле — `E007`
(см. [07-this.md](../07-classes/07-this.md)).

**Arc-marked @heap-класс (#416).** Вся эта секция применяется и к `@heap`-классу,
упомянутому в `Arc<...>`: `Arc<Node>[]` и `Node[]` такого класса — один и тот же
`Array_Node__` с arc-ветками free/push (arc-модель глобальна для класса, owning-формы
нет). См. [04-arc-weak.md](../04-ownership/04-arc-weak.md), раздел «Arc-классы».

### Поведение внутри функций

**Обычные функции** — передача массива по значению = move всего массива:

```typescript
function process(arr: number[]): void { /* владеет arr */ }
function view(arr: Ref<number[]>): void { /* borrow */ }
```

```c
void process_Array_f64(Array_f64 arr) { /* arr — owned-локаль callee: tsc_array_free_f64(&arr) на каждом выходе; caller затирает источник post-stmt */ }
void view_Array_f64(const Array_f64 *arr) { /* borrow pointer */ }
```

**Замыкания с array capture** — implicit **reference** (pointer на source):

```typescript
let data: number[] = [1, 2, 3];
const fn = (): number => data.length;
```

```c
typedef struct { Array_f64 *data; } _closure_0_env;  // pointer — reference
```

Массив захватывается **по ссылке** (pointer). Source жив, mutations visible. См. [06-closures.md](../06-functions/06-closures.md).

### Spread массивов

Spread **копирует** элементы — source жив. Move semantics для spread не применяется. `let`/`const` на source не влияет — всегда copy.

**Массивы примитивов — copy (source жив):**

```typescript
const nums: number[] = [1, 2, 3];
const copy = [...nums, 4, 5];  // copy — примитивы копируются
console.log(nums.length);      // 3 — nums жив
```

Примитивы — copy by value. Spread не потребляет источник.

**Массивы сложных типов — copy + retain (source жив):**

```typescript
const admins: Admin[] = [admin1, admin2];
const users = [...admins, ...guests];  // copy + retain, admins жив
console.log(admins[0].name);           // ok
```

```c
// struct copy каждого элемента + retain string-полей
Admin _d0[] = {admins.data[0], admins.data[1], guests.data[0], ...};
tsc_string_retain(admins.data[0].name);
tsc_string_retain(admins.data[1].name);
Array_Admin users = {.data = _d0, .length = 4, .capacity = 4};
// admins untouched
```

**Массивы из `Arc<T[]>` — retain:**

```typescript
const base: Arc<Item[]> = [item1, item2];
const listA = [...base, itemA];  // ok — retain, base жив
const listB = [...base, itemB];  // ok — retain, base жив
```

**Массивы строк — ARC Copy при spread:**

```typescript
let names: string[] = ["Alice", "Bob"];
const copy = [...names, "Charlie"];
// Каждый элемент: tsc_string_retain → копия struct
// names жив, строки живы (refcount++)
console.log(names[0]);  // "Alice" — жив
```

### Деструктуризация массивов

Деструктуризация **копирует** элементы — source жив. Move semantics для деструктуризации не применяется.

**Полная деструктуризация — copy всех элементов:**

```typescript
let arr: number[] = [1, 2, 3];
const [a, b, c] = arr;  // copy трёх элементов
console.log(arr[0]);     // 1 — arr жив
```

**Rest в деструктуризации — copy первого + deep copy rest:**

```typescript
let arr = [10, 20, 30];
const [first, ...rest] = arr;  // copy first + deep copy rest
console.log(arr[0]);           // 10 — arr жив
```

```c
double first = arr.data[0];       // copy (примитив)
Array_f64 rest = tsc_array_slice_f64(arr, 1, (int32_t)arr.length);  // deep copy
// arr untouched
```

Rest-часть — **независимая копия** через `tsc_array_slice_*`: malloc + memcpy. Source остаётся живым, cleanup source и rest независимы. Для `Array<string>` — `tsc_array_slice_string` делает `tsc_string_retain` каждого элемента.

**Деструктуризация массива объектов — copy + retain:**

```typescript
let users = [user1, user2];
const [first, ...rest] = users;  // copy: struct copy + retain string-полей
console.log(users[0].name);      // ok — users жив
```

**Деструктуризация массива строк — ARC Copy:**

```typescript
let names = ["Alice", "Bob"];
const [first, ...rest] = names;
// first: tsc_string_retain → ARC Copy
// rest: каждый элемент retain → ARC Copy
// names жив, строки живы (refcount++)
console.log(names[0]);  // "Alice" — жив
```

### Array `capacity` — owning vs non-owning

`Array<T>` struct имеет три поля: `data`, `length`, `capacity`. Значение `capacity` определяет owning semantics:

| `capacity` | Семантика | Кто освобождает `data` |
|------------|-----------|----------------------|
| `> 0` | **Owning** — массив владеет `data` | `tsc_array_free_*` при cleanup |
| `= 0` | **Non-owning** — `data` указывает на чужую память | Никто — `tsc_array_free_*` пропускает |

**Источники `capacity = 0` (non-owning):**

1. **Array range expression** (`arr[1..3]`): `{.data = arr.data + 1, .length = 2, .capacity = 0}` — view в оригинальный массив

Owning-литералы (включая async — через statement-free helper `_arrlit_N()`,
эмитящий heap-стор и возвращающий handle) всегда имеют `capacity > 0` и
`data` в heap — мутация и death-site free безопасны везде (#394 Ф2).

**`tsc_array_free_*` guard:**

```c
#define tsc_array_free_i32(arr) do { \
    Array_i32 *_a_ = (arr); \
    if (_a_->data && _a_->capacity > 0) free(_a_->data); \
    _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; \
} while(0)
```

Проверка `capacity > 0` гарантирует что non-owning arrays не вызовут `free` на чужую память.

**Мутация non-owning array = UB:** `push`, `pop`, `resize` на массиве с `capacity = 0` приведут к `realloc` на чужом указателе. Для мутации — используйте `.clone()` сначала.

### Desktop vs Embedded

| Аспект | Desktop | Embedded |
|--------|---------|----------|
| `Array<T>` | Heap, динамический рост через `realloc` | Фиксированный `T[capacity]` (статический или стековый) |
| `new Array<T>(100)` | `Array_i32 arr = tsc_array_create_i32(100);` (stack struct, heap data buffer) | `Array_i32 arr = {.data = buf, .capacity = 100, .length = 0};` |
| Move (zero-out) | `memset(&src, 0, sizeof(Array_i32))` | Аналогично |
| Ref/Mut borrow | Pointer (`const Array_i32*` / `Array_i32*`) | Pointer (идентично) |
| `arr.push(val)` | `realloc` при росте | Только если `length < capacity`, иначе ошибка |
| `tsc_array_free_string` | release каждого элемента | release = no-op (строки rodata) |
| Spread массива | Copy (retain для string-элементов), source жив | Copy (no-op retain для string-элементов), source жив |
| Деструктуризация массива | Copy элементов (retain для string), source жив | Copy элементов (no-op retain для string), source жив |
| Замыкания с array capture | Reference (pointer в env), source жив | Reference (pointer, идентично) |
| Деструктор | `free(arr.data)` + string cleanup | No-op или static reset |

**Ключевое отличие:** на embedded массивы — фиксированной ёмкости (`capacity` задана при создании, не растёт). `push` работает только если `length < capacity`. Нет `realloc`, нет heap. Деструктор — no-op (нечего освобождать).

### Почему так

Массивы — как классы: move semantics, zero-cost abstraction. Один владелец = один destructor call. Borrow (Ref/Mut) = pointer — блокирует мутацию пока жив. На embedded — фиксированная ёмкость, предсказуемое использование памяти.

### Срезы

По умолчанию срез — borrow (`Ref`), исходный массив остаётся жив. Явная аннотация типа даёт owned копию:

```typescript
const arr = [1, 2, 3, 4, 5];

const s = arr[1..3];          // Ref<number[]> — borrow, arr жив
const s: number[] = arr[1..3];   // number[] — owned копия [2, 3]
```

Borrow-срез блокирует мутацию источника пока жив:

```typescript
let arr = [1, 2, 3, 4, 5];
const s = arr[1..3];   // Ref — arr заимствован
arr.push(6);           // ошибка: arr заимствован
```

Отрицательные индексы и открытые срезы:

```typescript
const last = arr[-1];      // последний элемент (copy — примитив)
const tail = arr[1..];     // Ref<number[]> — с 1 до конца
const init = arr[..-1];    // Ref<number[]> — всё кроме последнего
const last2 = arr[-2..];   // Ref<number[]> — последние два
```

Срез `arr[1..3]` создаёт Array struct с `capacity = 0` (non-owning view) — см. раздел «Array `capacity` — owning vs non-owning» выше.
