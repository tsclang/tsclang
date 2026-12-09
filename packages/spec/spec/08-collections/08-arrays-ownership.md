# 08 — Массивы: ownership и семантика присваивания

> Spec status: verified · 2026-12-08 · #386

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

**Перенос cleanup (#360).** Вместе с ownership к `b` переходит и регистрация
`tsc_array_free_T(&a)` → `tsc_array_free_T(&b)` (рамка объявления `b`): выход
из scope освобождает payload ровно один раз. Источник без регистрации
(стек-литерал) не создаёт её и у назначения.

**Литералы и алиасы (#360).** Литерал `[1, 2, 3]` живёт в статическом C-буфере.
Если где-то в блоке по массиву (или по любому `let b = a`-алиасу этого массива)
вызывается `push`, pre-scan heapify-ит объявление КОРНЯ: элементы копируются в
heap при объявлении (`_tsc_xmalloc` + `memcpy`), регистрируется cleanup — push
не сделает `realloc` статического буфера (UB). Правило распространяется на
цепочки алиасов (`let b = a; let c = b; c.push(4);` heapify-ит `a`).

### Передача в функцию

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `foo(a)` (param: `T[]`) | Move binding'а: чтение `a` после вызова — `E002`; payload-cleanup остаётся у caller'а (callee НЕ освобождает параметры-массивы — single free) | `foo(a);` — слот не затирается, cleanup caller'а освобождает на выходе из scope |
| `foo(o.arr)` — массив-поле как аргумент (#384 A3) | ✅ легально по той же причине: handle-копия, single free у владельца | `take_Array_Inner(o.arr);` — без zero-out, без `_movedFields` |
| `foo(arr2[0])` — элемент-массив как аргумент (`arr2: Inner[][]`, #384 A3) | ✅ легально: элемент — handle-копия `Array_Inner`, callee её не освобождает | — |

```typescript
function sum(arr: number[]): number { ... }
let data = [1, 2, 3];
sum(data);
console.log(data.length);  // ❌ E002: use after move
```

```c
double sum_Array_f64(Array_f64 arr) { ... }  // arr — копия handle, callee не free
Array_f64 data = ...;
sum_Array_f64(data);
tsc_array_free_f64(&data);  // cleanup caller'а на выходе из scope
```

Примечание: zero-out слота у caller'а здесь не делается — при незатёртом
handle едиственная точка освобождения payload остаётся cleanup caller'а
(single free). Это осознанное отличие от локального move (`let b = a`),
где ownership фактически переходит и cleanup переносится.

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

### Присваивание в массив-поле (#386)

`o.arr = rhs` — присваивание в owned-массив-поле (`o` — локальный `Ident`, включая `this` в конструкторе/методе — рендерится как `self.items` / `self->items`). Инвариант: после любого такого присваивания payload поля — **heap-аллокация или нули** (free-макрос null/zero-safe, `Box_free` каскадом освобождает поле без условий). Прежний payload освобождается **до** записи нового (`tsc_array_free_Inner(&o.arr);` — free-макрос безопасен и для `{0}`-слота).

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `o.arr = [new Inner("bolt")]` | Heapify литерала: стековый `_lit_N` → `_tsc_xmalloc` + `memcpy` | `tsc_array_free_Inner(&o.arr); Inner _lit_0[] = {...}; Inner *_d_1 = _tsc_xmalloc(...); memcpy(...); o.arr = (Array_Inner){.data = _d_1, .length = N, .capacity = N};` |
| `o.arr = []` / зануление | Нулевой handle | `tsc_array_free_Inner(&o.arr); o.arr = (Array_Inner){0};` |
| `o.arr = new Inner[3]` | Heap + zero-init | `Inner *_d_0 = _tsc_xmalloc(3 * sizeof(Inner)); memset(_d_0, 0, ...); tsc_array_free_Inner(&o.arr); o.arr = (Array_Inner){.data = _d_0, .length = 3, .capacity = 3};` |
| `o.arr = a` (`a: let`, heap-источник) | **Move**: handle переносится, источник затирается | `tsc_array_free_Inner(&o.arr); o.arr = a; a = (Array_Inner){0};` |
| `o.arr = a` (`a` — стек-литерал) | Heapify-копия: payload копируется в heap, источник затирается | `tsc_array_free_Inner(&o.arr); Inner *_d_1 = _tsc_xmalloc(a.length * ...); memcpy(_d_1, a.data, ...); o.arr = (Array_Inner){.data = _d_1, ...}; a = (Array_Inner){0};` |
| `o.arr = a` / `this.arr = a` (`a` — параметр-массив функции/метода, включая конструктор) | Heapify-копия с retain: callee не владеет параметрами (single free, вызывающий чистит свой handle), параметр остаётся жив — читать `a` после можно, затирания нет | `tsc_array_free_Inner(&o.arr); Inner *_d_1 = _tsc_xmalloc(a.length * ...); memcpy(_d_1, a.data, ...); for (size_t _ri_ = 0; ...) tsc_string_retain(_d_1[_ri_].tag); o.arr = (Array_Inner){.data = _d_1, .length = a.length, .capacity = a.length};` — retain-цикл по контракту push-макроса (String-элементы и String-слоты классов; примитивы — без цикла) |
| `o.arr = a` (`a: const`) | ❌ `E003` / strict: ⚠️ `W008` + move | как move из const-источника |
| чтение `a` после `o.arr = a` | ❌ `E002: use of moved value` | — |
| `o.arr = xs[0]` (`xs: Inner[][]`) | ❌ `E009: cannot move out of array by index` | — |
| `o.arr = a.clone()` / вызов | Transfer: свежий payload от callee, free старого | `tsc_array_free_Inner(&o.arr); o.arr = tsc_array_clone_Inner(&a);` |
| `o.arr.push(x)` | Push в поле — elemType из типа поля (не падает в i32-макрос) | `tsc_array_push_Inner(&o.arr, ...);` |

Литералы и `new T[n]` в поле обрабатываются и в инициализации по умолчанию (`arr: Inner[] = [new Inner("d")]` — heapify в конструкторе), и в теле конструктора (`this.arr = [...]`), и в присваивании после создания. Параметр-массив в конструкторе (`constructor(a: Inner[]) { this.arr = a; }`) — та же heapify-копия с retain (строка таблицы выше): раньше это был молчаливый перенос handle параметра в поле — краш на стек-литерале (`free()` стековой памяти) и double free на heap-аргументе. Generic-инстанциации (`Tree_i32`) регистрируются в таблице классов компилятора наравне с обычными.

**Каскадный free-макрос для самоссылочных полей (#388 баг 2).** Free-макрос массива с элементом-классом каскадный — `X_free(&_a_->data[_i_])` per element, затем backing store. Самоссылочное поле (`Node { tag: string; kids: Node[] }`) обеспечивало макрос в момент, когда `Node_free` ещё эмитится (`_classFreeFn` не установлен) — макрос уходил в raw-форму (только `free(data)`) и строки элементов утекали. Теперь `_ensureClassFree` держит стек эмитящихся классов: макрос, обеспеченный для элемента из этого стека, ссылается на детерминированное имя `X_free` до его определения (макросы разворачиваются в точке использования, которая ниже обоих). Остаточное ограничение (#390): класс-элемент, объявленный в исходнике ПОЗЖЕ ссылающегося класса (`class Box { kids: Item[]; }` до `class Item { name: string; }`), в момент ensure ещё не зарегистрирован — макрос остаётся raw, строки элементов утекают.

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

**Владение и уничтожение.** Массив — единственный владелец каждого элемента. Free-макрос
каскадом освобождает каждый non-NULL элемент (`X_destructor` — release string-полей, затем
`tsc_free`), затем backing store (owning `capacity > 0` only). NULL-слоты пропускаются —
после move источника его cleanup-guard не деструкторит дважды.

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
`tsc_array_push_Node`, `tsc_array_free_Node`. Деструктор `Node_destructor`
генерируется автоматически при первом упоминании `Array_Node` (release всех string-полей).

**Клонирование (#387).** `arr.clone()` / `structuredClone(arr)` → `tsc_array_clone_Node(&arr)` —
поэлементный `Node_clone(_ca_->data[_ci_])` (heap-форма: свежий `tsc_malloc`-блок на элемент,
см. [04-clone.md](../04-ownership/04-clone.md)). Клон-массив владеет собственными аллокациями;
гейт `implements Clone` действует как обычно (`E025`). Макрос — тоже по голому имени класса.

### Поведение внутри функций

**Обычные функции** — передача массива по значению = move всего массива:

```typescript
function process(arr: number[]): void { /* владеет arr */ }
function view(arr: Ref<number[]>): void { /* borrow */ }
```

```c
void process_Array_f64(Array_f64 arr) { /* arr — копия handle; binding у caller помечен moved (E002), cleanup остаётся у caller */ }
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
2. **Async array literals**: в async-функциях данные литерала размещаются как `static` (переживают poll-цикл), struct = `{.data = static_arr, .length = N, .capacity = 0}`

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
