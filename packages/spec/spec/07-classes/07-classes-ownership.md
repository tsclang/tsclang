# 07 — Классы: ownership и семантика присваивания

> Spec status: verified · 2026-12-08 · #386

Классы — **move semantics**. Присваивание передаёт ownership, оригинал обнуляется.

### Обычные переменные

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `let b = a` | Move + zero-out | `User b = a; a = (User){0};` |
| `const b = a` | Move + zero-out | `const User b = a; a = (User){0};` |
| `b = a` (reassign) | Move + zero-out | `b = a; a = (User){0};` |

После move `a` обнуляется, доступ к `a` — ошибка компиляции (`E002: use after move`).

### Move из const-источника

| Паттерн | non-strict | strict |
|---------|------------|--------|
| `let b = a`, где `a: const` (класс) | ❌ `E003: cannot move out of "const" binding` | ⚠️ `W008` + move + zero-out |
| `let b = a`, где `a: const` (tuple, скалярный алиас) | ❌ E003 | ❌ E003 — затирание невозможно |
| `let b = refParam` (параметр `Ref<T>`) | ❌ `E004: cannot move out of "Ref<T>" borrow` | ❌ E004 |

W008-затирание в strict требует, чтобы C-декларация источника не была `const`-qualified: обычные классы подавляют квалификатор (interior mutability), `Array_<T>` — interior-mutable коллекция, тоже затираема; tuples и скалярные алиасы сохраняют C-`const` — запись в них была бы UB, поэтому даже strict даёт E003.

### Move из поля объекта

`let b = o.inner` для owned-поля класса — **move**: значение покидает объект, слот поля обнуляется. Без zero-out cleanup объекта и cleanup нового владельца дважды освобождают один payload (#355 п.9).

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `let b = o.inner` (`o: let`) | Move + zero-out слота поля | `Inner b = o.inner; memset(&o.inner, 0, sizeof(Inner));` |
| `let b = o.arr` (`o.arr: Inner[]`, `o: let`) | Move + zero-out слота поля + cleanup получателя (#384 A3, #386) | `Array_Inner b = o.arr; memset(&o.arr, 0, sizeof(Array_Inner));` + `tsc_array_free_Inner(&b)` в scope-выходе |
| `let b = o.inner` (`o: const`) | ❌ E003 / strict: ⚠️ W008 + zero-out | как для Ident-источника (таблица выше) |
| `let b = refParam.inner` (параметр `Ref<T>`) | ❌ E004 | — |
| `let b = this.inner` / `let b = param.inner` (владелец без zero-out-слота) | ❌ `E007: cannot move out of field` (#384) | — |
| `let s = o.label` (поле `string`) | Retain-копия, источник жив | `tsc_string_retain(o.label); String s = o.label;` |
| `h.inner = o.inner` — store в class-field из поля | Retain-копия + free-old (#354): владелец-источник не влияет на звукость — `let`/`const`/параметр/`this` дают один и тот же стор (#453: E003 старых зондов был контрактом by-value-аргумента вызова, не стора) | `{ Inner _tsc_tmp = o.inner; tsc_string_retain(_tsc_tmp.tag); Inner_free(&h.inner); h.inner = _tsc_tmp; }` |
| чтение `o.inner` после move | ❌ `E006: use of moved field` | — |

Tuple-поля: strict не затирает (C-декларация объекта остаётся `const`) — см. таблицу выше. Деструктуризация (`const { inner } = o`) — по-прежнему copy-семантика, на move из поля не влияет.

**E007 и zero-out-слот (#384).** Move из поля звук только когда слот владельца затирается после копии — это умеет только локальный `let` (и `const`+strict). У `this` и value-параметров zero-out-слота нет: cleanup владельца (метод освобождает receiver-объект после возврата, callee — параметр) освобождает и поле, и копию — преждевременный release + double release. Раньше такие позиции молча компилировались в сырую поверхностную копию; теперь это `E007`. Ошибка действует только для полей-классов **с реальным `_free`** (string/nested/nullable-поля): класс из одних примитивов (например, `Pair { a: i32; b: i32; }`) тривиально копируем — геттер `return this.pair;` для него остаётся легальным. **Массив-поля (#384 A3)** — всегда owned-handle, исключение «тривиально копируем» к ним не применимо: `return this.arr` / `let b = param.arr` — `E007` при любом типе элементов. При легальном move (`let`-владелец) получатель получает cleanup-регистрацию (`tsc_array_free_<T>(&b)`): инвариант #386 гарантирует, что payload массив-поля — heap-аллокация или нули (литералы и `new T[n]` в поле heapify-ятся, присваивания идут через перехватчик с free старого payload), так что cleanup получателя всегда безопасен — ни утечки, ни double free. Обходные пути: `Ref<T>`-заимствование (`look(this.inner)` при `look(x: Ref<Inner>)` → `look_ref_Inner(&self.inner)`), глубокая копия через `.clone()` / `structuredClone` (`take(this.inner.clone())` → `take_Inner(Inner_clone(&self->inner))`, гейт `implements Clone` — см. [04-clone.md](../04-ownership/04-clone.md), #384 A2) или явная копия через конструктор (`new Inner(this.inner.tag)`); для массивов — `this.arr.clone()` → `tsc_array_clone_<T>` (элементы должны реализовать `Clone`).

### Присваивание элементу массива и `push` (#355 п.10)

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `arr[i] = it` (класс с owned-полями, `it` — lvalue) | **Retain-копия**, источник жив | `{ Item _tsc_tmp = it; tsc_string_retain(_tsc_tmp.name); Item_free(&arr.data[i]); arr.data[i] = _tsc_tmp; }` |
| `arr[i] = new Item(...)` | Replace: free старого элемента + move темпа | `{ Item _tsc_tmp = Item_new(...); Item_free(&arr.data[i]); arr.data[i] = _tsc_tmp; }` |
| `arr.push(it)` (`it: let`) | **Move** + zero-out источника | `tsc_array_push_Item(&arr, it); it = (Item){0};` |
| `arr.push(it)` (`it: const`) | ❌ `E003` / strict: ⚠️ `W008` + zero-out | как move из const-источника |

Почему `arr[i] = it` — retain-копия, а `push(it)` — move: оператор `=` зеркалит field-assign #354 (RHS обычно живой lvalue — источник сохраняет свою ссылку, заменяемый элемент освобождается), а `push` — явная передача владения в коллекцию, зеркально `foo(a)`. Без zero-out после `push` cleanup источника и поэлементный free массива дважды освобождали один payload; без retain-copy в `arr[i] = it` — то же самое.

**`Array<@heap-класс>`** — поддержан (#361): элементы — указатели `X *`, каноническая пара `Array_X`/`X *`, массив владеет аллокациями (free-каскад), push = move. Подробности — [08-arrays-ownership.md](../08-collections/08-arrays-ownership.md), раздел «Массивы @heap-классов».

### Передача в функцию

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `foo(a)`, `a: let` | Move + zero-out после вызова | `foo(a); a = (User){0};` (через `_postStmtCleanups`) |
| `foo(a)`, `a: const` | ❌ `E003`; в strict — `W008` + zero-out | `foo(a); a = (User){0};` (strict) |
| `foo(a)`, `a` — параметр текущей функции | Move + zero-out (как `let`) | `foo(a); a = (User){0};` |
| параметр `u: User` внутри `foo` | **Callee владеет параметром** | `User_free(&u)` в конце тела и на каждом `return` |
| `return u;` (параметр) | Move наружу — release подавлен | `return u;` без `User_free(&u)` |
| `foo(o.inner)` / `obj.m(o.inner)` — поле как аргумент | ❌ `E007: cannot move out of field` (#384) | — |
| `foo(arr[0])` / `obj.m(arr[0])` — элемент массива как аргумент | ❌ `E009: cannot move out of array by index` (#384) | — |
| `foo(o.arr)` / `foo(arr2[0])` — **массив**-поле / элемент-массив как аргумент | ❌ `E007` / `E009` — параметр-массив стал owned-локалью callee (#394 Ф2), перенос из поля/элемента — double free; escape — `.slice()` / `.clone()` ([08-arrays-ownership.md](../08-collections/08-arrays-ownership.md)) | — |
| `return this.inner;` / `return o.inner;` — поле как return | ❌ `E007` (#384) | — |
| `return this.pair;` (`Pair` без owned-полей) | ✅ поверхностная копия безвредна | `return self.pair;` |
| `obj.m(a)` — метод (static / value / `@heap` / через интерфейс) | Те же move-правила, что и `foo(a)` (#367) | `Obj_m(&obj, a); a = (User){0};`; vtable: `s.vtable->m(s.self, a);` + zero-out |
| `show(a)` — лямбда/замыкание (`tsc_closure`) | Те же move-правила, что и `foo(a)` (#366) | `((void (*)(void *, User))show.fn)(show.env, a); a = (User){0};` |
| `a.m()` — **move-метод**, `a: let`/параметр | Receiver — owned-значение by value: move + zero-out (#385) | `A_m(a); a = (A){0};` |
| `a.m()` — move-метод, `a: const` | ❌ `E003`; в strict — `W008` + zero-out (паритет с args) | `A_m(a); a = (A){0};` (strict) |
| `a.m()` — move-метод, `a` — Ref/Mut/Arc | ❌ `E016` | — |
| `o.inner.m()` / `xs[0].m()` — move-метод на поле/элементе | ❌ `E007` / `E009` — всегда, без исключения «тривиально копируем» (#385) | — |
| `self` внутри move-метода | **Callee владеет self** (#385) | `A_free(&self)` на каждом выходе; `return self;` / `return this;` подавляет |
| `a.m()` в statement-позиции (owned-возврат) | Temp + немедленный free результата (#385) | `A _move_call_0 = A_m(a); A_free(&_move_call_0); a = (A){0};` |
| параметр `it: User` внутри лямбды/замыкания | **Callee владеет параметром** (#366) | `User_free(&it)` в конце тела; expr-тело: temp + free + return; forward-декларация `User_free` в секции fwd (лямбды эмитятся выше topLevel) |

```typescript
function process(u: User): void { /* владеет u */ }
let user = new User("Alice", 30);
process(user);
console.log(user.name);  // ❌ E002: use after move
```

```c
void process_User(User u) {
    /* ... */
    User_free(&u);       // callee освобождает owned-параметр
}
User user = User_new("Alice", 30);
process_User(user);
memset(&user, 0, sizeof(User));  // zero-out после вызова
```

Обоснование (#355 follow-up): value-параметр класса — owned-локаль callee. Раньше callee не освобождал его (утечка heap-payload при move-вызове: источник затирался `{0}`, его cleanup становился no-op, а копия в callee жила вечно). Zero-out источника распространён на параметры и `const`+strict (`W008`) — без него cleanup источника и освобождение параметра в callee дважды освобождали бы один payload. `return u;` отдаёт владение вызывающему — release подавляется тем же механизмом, что и для локалей (`_suppressCleanupFor`).

Те же правила действуют для всех видов вызова (#366, #367): методы (static, value `X_m(&obj, …)`, `@heap` `X_m(obj, …)`, вызов через интерфейс `obj.vtable->m(obj.self, …)`; ресивер не обязан быть Ident — `arr[i].m()` / `h.node.m()` резолвятся по C-типу ресивера: `X *` → `X_m(arr.data[i])`, value → `X_m(&ps.data[i])`, #410; Arc-Ident-ресивер `let a: Arc<T>; a.m()` — ручка это `T *`: `T_m(a)`, move-метод → E016 (#414)) и вызовы лямбд/замыканий (`tsc_closure` через `.fn/.env`, оба пути hoist — без captures и с env). Caller маркирует и затирает owned-аргументы идентично `foo(a)` (`_moveMarkOwnedArgs` по resolved C-типам параметров callee); callee (метод — через `emitFuncBody`, лямбда/замыкание — через `_pendingParamCleanups` в hoist-путях) освобождает параметр тем же механизмом, что и функция. Для expr-тела лямбды значение сначала вычисляется в temp, затем параметры освобождаются, затем `return temp` (выражение может читать их поля); `return it;` — move наружу, release подавлен.

**Shape-классы не участвуют.** Синтезированные shape-классы (`_anon_*`, `Pick`/`Omit`/`Partial`) — `_userClass === false` в `ClassMeta` — могут алиасить заимствованные поля и не получают callee-side release (#355), поэтому на call-site они тоже не move-маркируются. Это осознанное ограничение: ownership для shapes регулируется отдельно на уровне полей-источников.

**Поле/элемент в move-позиции (#384).** Когда аргумент вызова — не Ident, а `o.inner` / `arr[0]`, callee получает поверхностную копию и освобождает её (owned-параметр), а владелец всё ещё освобождает оригинал — double release. Проверка `_checkMoveOutOfOwner` на codegen-контексте перехватывает три позиции **до** эмиссии: (а) аргумент by-value owned-параметра — во всех трёх путях диспетчеризации (прямой вызов функции, метод, лямбда/замыкание), (б) `return`-значение (после E017-проверок заимствований; `Ref`/`Mut`-returns не затрагиваются), (в) let-init из `this`/параметра. Member-цепочка (`o.a.b`) проходится до корня-Ident: геттеры/методы в цепочке дают свежее значение (не ошибка), pointer-поля (nullable/`@heap` → `X *`) — заимствование указателем (не ошибка), `string`-поля — retain-копия. Для Index-выражений ошибка — расширенный `E009` (только элементы-классы с `_free`; let-позиция E009 была и раньше). Массив-поле (`o.arrField`) и элементы-массивы (`arr2[0]: Array<Y>`) в return-, let- и аргумент-позициях закрыты теми же `E007`/`E009`; аргумент-позиция закрыта в #394 Ф2 — параметр-массив стал owned-локалью callee (зеркало #355), перенос из поля/элемента дал бы double free (см. [08-arrays-ownership.md](../08-collections/08-arrays-ownership.md)). Для вложенных массивов (`arr2: Y[][]`) E009 действует без исключения «тривиально копируем»: элемент `Array_Y` — всегда owned payload. `Array<Ref<T>>`-элементы — заимствования (`ref_`-указатели), копия по индексу легальна. Обход для обеих ошибок — `.clone()` (см. [04-clone.md](../04-ownership/04-clone.md)).

### Контракт move-методов (#385)

`move` в объявлении метода — **единственный источник истины**: метод получает `self` по значению (`static A m(A self, …)`), а не указатель. Старая эвристика «возвращает класс → это move» удалена: метод без `move`, возвращающий класс, — обычный заимствующий метод (`const A *self` / `A *self`), у которого receiver остаётся живым у вызывающего. Это меняет ABI: `echo(it: Item): Item` без `move` эмитится как `Item Item_echo(const Item *self, Item it)`.

Контракт зеркален параметрам-значениям #355:

- **Callee владеет self.** `A_free(&self)` регистрируется как cleanup параметра: выполняется на провале тела, каждом раннем `return` и goto-cleanup. `return self;` (или `return this;`) отдаёт владение вызывающему — release подавляется. Класс без `_free` (все поля примитивы) тривиально копируем — cleanup не нужен.
- **Caller затирает receiver.** `let`/параметр: `a = (A){0};` после вызова (cleanup вызывающего становится no-op); `const` в strict — `W008` + zero-out, вне strict — `E003`; Ref/Mut/Arc — `E016` (нельзя передать заимствование во владение); повторное чтение `a` — `E002`.
- **Receiver — только целая owned-локаль.** Поле (`o.inner.m()`) или элемент массива (`xs[0].m()`) перенесли бы payload из места, которое владелец продолжит освобождать: `E007` / `E009` всегда, без исключения «тривиально копируем» (в отличие от `_checkMoveOutOfOwner` для аргументов).
- **Statement-позиция.** `a.dispose();` с owned-возвратом паркует результат в temp и сразу освобождает: `A _move_call_0 = A_m(a); A_free(&_move_call_0); a = (A){0};`. Void-возврат — просто вызов.

```c
static void Res_dispose(Res self) {   // move-метод: self по значению
    tsc_out_string(self.tag);
    Res_free(&self);                  // callee освобождает self
}
Res_dispose(r);
r = (Res){0};                          // caller затирает свой слот
```

Ограничения (`E412`): конструктор не может быть `move` (`move new`); `move`-метод на `@heap`-классе не поддержан (heap-объекты передаются указателем, by-value self не существует); `move`-метод не может реализовывать метод интерфейса — vtable-слот типизирован `void (*)(void *self)` и зовёт функцию с указателем, а move-метод ждёт self по значению (несовместимый fn-pointer + реинтерпретация указателя как структуры). Из заимствующего (не-move) метода `return this;` с by-value классом возвращает точку: `return (*self);` — но для класса с owned-полями это поверхностная копия, алиасящая payload между двумя владельцами → `E412` (пометить метод `move` или вернуть `.clone()`); тривиально копируемые классы остаются легальными.

### Ref\<T\> / Mut\<T\>

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `const b: Ref<User> = a` | Immutable borrow | `const User *b = &a;` + borrow tracking |
| `const b: Mut<User> = a` | Mutable borrow | `User *b = &a;` + borrow tracking |
| `const b: Ref<User> = a` (где `a: const`) | ✅ ok | borrow из const — read-only |
| `const b: Mut<User> = a` (где `a: const`) | ❌ ошибка | нельзя Mut из const binding |

### Arc\<T\> / Weak\<T\>

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `const b: Arc<User> = a` | **Ошибка** — `a` не является `Arc<T>` | Нельзя создать Arc из owned |
| `const b: Weak<User> = a` | **Ошибка** — `a` не является `Arc<T>` | Weak только из Arc |

### Borrow из массива

`arr[i]` для сложных типов — только borrow (`Ref<T>`), move по индексу запрещён:

```typescript
const u: Ref<User> = users[0];     // ✅ borrow
const u = users[0];                // ❌ E009: cannot move out of array by index
const u = users.remove(0);         // ✅ move + удаление из массива
take(users[0]);                    // ❌ E009 — элемент как аргумент (#384)
return users[0];                   // ❌ E009 — элемент как return (#384)
```

E009 в arg/return-позициях (#384) действует для элементов-классов с реальным `_free` — зеркало правила E007 для полей: callee освобождает owned-копию параметра, а массив освобождает элемент при своём cleanup → double release. Элементы-примитивы и `string` (retain-копия) не затрагиваются.

### Borrow полей объектов — запрещён

```typescript
const u: Ref<User> = container.user;  // ❌ Cannot borrow a class field
const m: Mut<User> = container.user;  // ❌ Cannot borrow a class field
```

**Паттерн 1: передавать весь объект как `Ref<Container>`:**

```typescript
function getName(c: Ref<Container>): string {
    return c.user.name;   // ✅ доступ внутри функции
}
```

Auto-borrow делает pass-through эргономичным — `buf` передаётся без явной аннотации `Ref<>` на callsite:

```typescript
parser.parse(buf, 0)   // buf автоматически заимствуется как Ref<Buffer>
parser.skip(buf, 5)    // borrow отпускается после каждого вызова
```

**Паттерн 2: `{}` блок для тонкого контроля borrow lifetime**

Если нужно явно ограничить продолжительность borrow — обычный блок `{}`. Borrow checker уважает block-level scope без дополнительных ключевых слов:

```typescript
let buf = new Buffer(input)
{
    const ref: Ref<Buffer> = buf   // borrow начинается
    parser.parse(ref, 0)
    parser.skip(ref, 5)
}   // ref dropped — borrow заканчивается
buf.append(more)   // ✅ — buf снова свободен для мутации
```

> **Примечание:** borrow на коллекции (включая `arr[i]`) блокирует мутацию только до конца `{}`-scope, в котором создана переменная-borrow. После выхода из блока мутация снова разрешена.

**Паттерн 3: `Arc<T>` (только desktop)**

Если методов много и многословность неприемлема — `Arc<T>` даёт ARC-семантику вместо borrow. Не работает на embedded.

**Паттерн 4: owned поле**

Если данные принадлежат самому объекту — хранить как owned поле, не borrow:

```typescript
class Parser {
    data: Buffer   // owned — не borrow
    constructor(input: u8[]) {
        this.data = new Buffer(input)
    }
    parse(pos: usize): Token { ... }  // доступ через this.data
}
```

Цена: `Parser` владеет `Buffer` и не может работать с чужими данными без клонирования.

**Решение для итераторов** — замыкание (см. [05-for-of-iteration.md](../05-control-flow/05-for-of-iteration.md)): `Ref<T>` в замыкании разрешён, так как замыкание стековое и не может пережить источник.

### Классы с string-полями

Компилятор автоматически генерирует `ClassName_free()` — деструктор, который вызывает `tsc_string_release` для каждого string-поля и `tsc_array_free_<T>(&self->field)` для каждого owned массив-поля (`Array_<T>` без `*`). Функция **не** вызывает `free(self)` — классы размещаются на стеке как value types. Генерируется для классов, имеющих string-поля или owned массив-поля, а также для **всех** `extends Error` классов — встроенный `TscError _base` владеет `message`, поэтому `X_free` release'ит `self->_base.message` независимо от того, участвует ли класс в `throws` (#369: раньше не-throws-использование `const e = new MyErr("x")` утекало message — `_free` не эмитился; `e.message` давал невалидный C).

```typescript
class User {
    name: string;
    email: string;
}
```

```c
static void User_free(User *self) {
    if (!self) return;
    tsc_string_release(self->name);
    tsc_string_release(self->email);
}
```

**Каскад массив-полей (#386).** Для owned `Array_<T>`-поля деструктор освобождает весь payload: `tsc_array_free_<T>(&self->arr)` — per-element `T_free` + backing store. Инвариант: payload массив-поля всегда heap-или-нули (литералы/`new T[n]` в поле heapify-ятся на всех путях инициализации, присваивание в поле освобождает старый payload — см. [08-arrays-ownership.md](../08-collections/08-arrays-ownership.md), «Присваивание в массив-поле»), поэтому безусловный free в деструкторе безопасен.

```typescript
class Box { arr: Inner[]; constructor() { this.arr = [new Inner("bolt")]; } }
```

```c
static void Box_free(Box *self) {
    if (!self) return;
    tsc_array_free_Inner(&self->arr);
}
```

Деструктор вызывается в cleanup-секции при выходе из scope, где класс был создан или перемещён: `User_free(&u)`.

### Поведение внутри функций

**Обычные функции** — передача по значению = move, по Ref/Mut = borrow:

```typescript
function process(u: User): void { /* владеет u */ }
function view(u: Ref<User>): void { /* borrow */ }
function modify(u: Mut<User>): void { /* mutable borrow */ }
```

```c
void process(User u) { /* u перемещён, caller обнулён */ }
void view(const User *u) { /* borrow pointer */ }
void modify(User *u) { /* mutable borrow pointer */ }
```

**Замыкания с class/array capture** — implicit **reference** (pointer на source).

Class/array захватывается **по ссылке** (pointer). Source жив, mutations видны. Примитивы — copy (snapshot). Строки — retain (ARC copy). Для explicit capture: `[x: Ref<T>]` (read-only), `[x: Mut<T>]` (mutable). Move capture `[x: T]` убран.

Подробнее: capture model, примеры, C-representation, ограничения — см. [06-closures.md](../06-functions/06-closures.md).

### Spread объектов

Spread **копирует** поля — source жив. Move semantics для spread не применяется. `let`/`const` на source не влияет — всегда copy.

**Object spread — всегда copy:**

```typescript
let base = { x: 1, name: "Alice" };
const extended = { ...base, extra: 42 };
console.log(base);    // ok — base жив
console.log(base.x);  // 1
```

```c
tsc_string_retain(base.name);
BaseType extended = {.x = base.x, .name = base.name};
extended.extra = 42;
// base untouched
```

Все поля копируются в новый объект, оригинал не тронут. string-поля — retain (новый владелец).

**Object spread из `const` — тоже copy:**

```typescript
const base = { x: 1, name: "Alice" };
const extended = { ...base, extra: 42 };
console.log(base);  // ok — base жив
```

`let`/`const` на source не влияет на copy/move — spread всегда copy (см. [08-spread-destructuring.md](../08-collections/08-spread-destructuring.md), D1).

**Object spread из `Arc<T>` — retain:**

```typescript
const obj: Arc<Config> = new Config();
const a = { ...obj, y: 2 };  // ok — retain, obj жив
const b = { ...obj, z: 3 };  // ok — retain, obj жив
```

**string-поля при spread** — retain при копировании (новый владелец), release в cleanup:

```typescript
let base = { name: "Alice" };
const extended = { ...base };
// extended.name: retain("Alice") — новый владелец
// cleanup: tsc_string_release(extended.name)
```

### Доступ к полю — borrow по умолчанию

Обращение к полю сложного типа без аннотации возвращает `Ref`:

```typescript
const user = new User("Alice", [1, 2, 3]);

const name = user.name;    // Ref<string> — borrow, user жив
const age = user.age;      // number — copy (примитив)

console.log(user);         // ok — user не тронут
console.log(user.name);    // ok
```

Чтобы переместить поле — явная аннотация типа владельца:

```typescript
const name: string = user.name;  // string (T) — move
console.log(user.name);          // ошибка: поле перемещено
console.log(user.age);           // ok — остальные поля живы
console.log(user);               // ошибка: нельзя использовать user целиком после move поля
```

### Возврат borrow из метода

Возвращаемый `Ref<T>`/`Mut<T>` неявно привязан к `this`:

```typescript
class Config {
    data: string[];

    getFirst(): Ref<string> {
        return this.data[0];  // привязан к this
    }
}

const config = new Config();
const s = config.getFirst();  // ok — s привязан к config
console.log(s);               // ok
```

```typescript
let s: Ref<string>;
{
    const config = new Config();
    s = config.getFirst();  // borrow привязан к config
}  // config умер
console.log(s);  // ошибка: config умер, s dangling
```

### Borrows в полях класса — запрещено

```typescript
class View {
    data: Ref<User[]>;  // ошибка: нельзя хранить borrow в поле
}
```

Альтернативы:

```typescript
// Владеем данными
class View {
    data: User[];  // owned
}

// Или Arc
class View {
    data: Arc<User[]>;  // ARC
}

// Временный доступ — через параметр метода
function renderView(data: Ref<User[]>) { ... }
```

### Деструктуризация объектов

Деструктуризация **копирует** поля — source жив. Move semantics для деструктуризации не применяется. `let`/`const` на source не влияет — всегда copy.

**Полная деструктуризация — copy всех полей:**

```typescript
let user = new User("Alice", 30);
const { name, age } = user;  // copy: name retain, age copy
console.log(user.name);      // "Alice" — user жив
```

**Переименование:**

```typescript
const { name: userName, age: userAge } = user;
```

**Частичная деструктуризация — copy указанных полей:**

```typescript
const { name } = user;  // copy: name retain, остальные поля нетронуты
console.log(user.name); // "Alice" — user жив
```

Type annotation указывает тип source, но **не меняет** copy-семантику (05d, D4).

**Частичная деструктуризация с rest — copy указанных полей + deep copy rest:**

```typescript
let user = { name: "Alice", age: 30, email: "a@b.c" };
const { name, ...rest } = user;  // copy name + copy rest
console.log(user.name);          // "Alice" — user жив
```

**Деструктуризация с Ref — copy + retain string-полей:**

```typescript
const { name }: Ref<User> = user;  // copy: name retain, user жив
```

**string-поля при деструктуризации** — retain при извлечении (новый владелец), release в cleanup:

```typescript
const { name, email } = user;
// name: retain("Alice"), email: retain("a@b.c")
// cleanup: tsc_string_release(name); tsc_string_release(email);
```

### Desktop vs Embedded

| Аспект | Desktop | Embedded |
|--------|---------|----------|
| `new User()` | `User u = User_new(args);` — stack value, return by value | Аналогично: `User u = {0};` (на стеке или в BSS) |
| Move (zero-out) | `memset(&src, 0, sizeof(T))` | Аналогично |
| Ref/Mut borrow | Pointer (`const T*` / `T*`) | Pointer (идентично) |
| `ClassName_free()` | Release string-полей только (без `free(self)`) | No-op (string-поля — no-op retain/release) |
| Замыкания с class capture | Reference (pointer в env), source жив | Reference (pointer, идентично) |
| Spread объекта | Copy полей + retain string-полей, source жив | Copy полей (string — no-op retain), source жив |
| Деструктуризация объекта | Copy полей + retain string-полей + cleanup release, source жив | Copy полей (string — no-op), source жив |
| Деструктор при exit | `User_free(&u)` — release string-полей | No-op |

**Ключевое отличие:** классы — **value types**, размещаются на стеке как struct. Конструктор возвращает struct by value (`User User_new(args) { User self = {0}; ... return self; }`), call site: `User u = User_new(args)`. Нет `malloc`/`free` для самого объекта. `ClassName_free(&u)` освобождает только string-поля, не вызывает `free(self)`. На embedded нет heap → нет `malloc`/`free` вообще. String-поля на embedded — no-op retain/release (ring buffer).

### Allocation Strategy

Модель аллокации класса — **две независимые оси** (#399):

1. **Представление + владение.** По умолчанию класс — value type на стеке. Источники heap/pool/arena переводят класс на единое owning-представление **`X*`**: NULL-or-owns, move = pointer copy + zero-out источника, деструктор — в каждой точке смерти. Представление не зависит от источника байтов.
2. **Источник байтов.** Откуда физически берётся блок: `heap` (malloc), `pool` (BSS-слоты), `arena` (bump-аллокатор). Источник определяет только физику памяти — аллокатор, освобождение, поведение при исчерпании, — но не владение, не синтаксис `new` и не точки смерти.

Правило: **деструктор — всегда, память — по стратегии источника.** Точка смерти (auto-drop при scope exit, `drop()`, drop-on-overwrite, `p = null`) запускает `X_free` — деструктор полей (release string-меток, каскады во вложенные owner-объекты) — при любом источнике. Освобождение самого блока — свойство источника:

| Источник | Аллокация блока | Освобождение блока | Исчерпание |
|----------|-----------------|--------------------|------------|
| `heap` | `tsc_malloc` | `tsc_free` в точке смерти | `malloc == NULL` → abort (OOM) |
| `pool` | слот BSS-пула (bitmask, O(1)) | слот возвращается в пул в точке смерти | пул полон → `new` бросает исключение (try/catch) |
| `arena` | `tsc_arena_alloc` (bump) | **по-одному никогда** — только `name.reset()` оптом | bump за границу → `panic[E403]` |

Нейминг-протокол: **drop** — операция владения (погасить owner-указатель; использование после смерти → `E002`), **reset** — операция ресурса (метод `Arena.reset()` над самой ареной, не над её объектами).

**Декораторы.** `@alloc(strategy, size?, name?)` — универсальная форма выбора источника; `@heap` / `@pool(N)` / `@arena(name)` — сахара той же семантики (zero-breaking). Источник на классе — ровно один (`@alloc`/`@heap`/`@pool`/`@arena`/`@struct` взаимно исключают друг друга), ортогонален осям `@packed`/`@align` и не образует новых представлений.

**Платформенный гейт — capability, а не стратегия.** Источник `heap` требует `allocator: "heap"`; на `allocator: "static"` → `E301`. Pool и arena доступны на всех платформах; у арены есть static-плечо: `Arena.new(N)` (malloc-бэкер, виден в heap-диагностике) или `Arena.new(N, allocator: "static")` (BSS-блок без malloc, N — литерал; буфер эмитится с `__attribute__((aligned(2*sizeof(void*)))` — гарантия блоков одинакова на обоих плечах, #401).

**Потолок выравнивания.** Каждый источник гарантирует свой бюджет выравнивания: heap — `max_align_t` (profile-поле `max_align`), arena — `2*sizeof(void*)` (bump-округление + выровненная база обоих плеч), pool — не ограничен (BSS-массив наследует выравнивание typedef). `@align(N)` сверх бюджета источника → `E412` (#401); детали — `07-packed-align.md` → «`@align(N)` и источники аллокации».

Сводка по декораторам (представление × источник):

| Тип класса | Синтаксис | C-вывод | Размещение | `T \| null` | Move | Drop |
|------------|-----------|---------|------------|-------------|------|------|
| `class` (default) | `new Point(10, 20)` | `Point p = Point_new(10, 20)` | Стек (на всех платформах) | `opt_Point` inline | memset src=0 | `_free()` release string-полей |
| `@struct` | `new Point()` + присваивание полей | `Point p = {0}` | Стек/inline | Запрещён | copy | no-op |
| `@pool(N)` | `new Gem(42)` | alloc from pool + constructor (fresh slot: zero-arg ctor тоже вызывается, ctor-less `new` пишет zero/field-default литерал — повторно занятый слот начинается с чистого состояния) | BSS static pool | `Gem *` (NULL = нет слота) | pointer copy + `a = NULL` | `drop()` или auto-drop |
| `@heap` | `new Node(42)` | `malloc + constructor` | Heap | `Node*` (NULL) | pointer copy + `a = NULL` | auto-free при scope exit |
| `@arena(name)` | `new Particle(1)` | `tsc_arena_alloc(&name, …)` + constructor | Арена `name` (`Arena.new(N)`) | `Particle*` (NULL) | pointer copy + `a = NULL` | деструктор при scope exit (`X_free`), блок — никогда (память возвращается только `name.reset()`) |

#### Принципы

1. **Классы = value types** на стеке по умолчанию; heap/pool/arena — owning-`X*`. `allocator: "heap"` означает malloc для `Array`, `Map`, `Set`, closures + источника `heap`.
2. **Единый синтаксис `new`** для всех типов классов (П2 — совместимость с TypeScript). Разница — только источник байтов и C-вывод.
3. **Move semantics** на всех платформах: `let b = a` — bitwise copy (value) или pointer copy + zero-out (`X*`), `a` помечается как moved.
4. **Детерминированное освобождение** — никакого GC, никакого ARC. Деструктор — compile-time предсказуемо в каждой точке смерти, память — по стратегии источника. Сводная матрица — ниже («Матрица точек смерти»); детали — `@pool(N)` → «Drop-on-overwrite» и `@arena(name)` → «Move / drop / точки смерти».

#### Матрица точек смерти (источник × форма)

Каноническое покрытие — тесты `14-stdlib/drop-matrix`. Деструктор (`X_free`: release string-меток, каскады во вложенные owner-объекты; POD-поля — пустое тело) срабатывает **в каждой ячейке**; память — по стратегии источника:

| Форма смерти | `@heap` | `@pool(N)` | `@arena(name)` |
|--------------|---------|------------|----------------|
| явный `drop(x)` | `X_free` + `tsc_free` + nullout | `X_free` + слот в пул (сброс бита маски) + nullout | `X_free` без free блока + nullout; bump НЕ откатывается |
| auto-drop (scope exit) | то же, на выходе scope | то же | то же; блок живёт до `name.reset()` |
| `x = new X(…)` (overwrite) | **RHS-first**: сперва новый блок, потом смерть старого | **drop-old до RHS** — последний собственный слот не даёт pool-full | RHS-first (как heap); смерть старого — `X_free` без free |
| `x = null` | смерть + локаль `NULL` | то же | то же; death point, блок живёт |
| `b = a` (move-in) | старое значение `b` умирает до въезда указателя | то же | то же |
| чтение после смерти | `E002` (use of moved value) | `E002` | `E002` |

После любой смерти авто-drop на выходе scope видит `NULL`/consumed — no-op, двойного освобождения нет. Некомпилируемые формы `drop` — `E416` (раздел `@pool(N)` → `drop()`). Параметры функций владельцами не являются — drop-old при переприсваивании параметра не эмитится.

### Почему так

Move semantics = zero-cost abstraction. Нет refcount, нет runtime overhead. Один владелец = один destructor call. Borrow (Ref/Mut) = pointer — нулевой overhead, но compile-time guarantee безопасности.

---

## `@struct` — value-type class

Декоратор `@struct` превращает класс в **принудительный value-type** — плоская структура без heap и vtable, размещается inline в родительском scope.

### Синтаксис

```typescript
@struct
class Point { x: i32; y: i32; }

// Создание — через new, без аргументов; значение живёт на стеке
let p = new Point();
p.x = 10;
p.y = 20;
```

### C-вывод

```c
typedef struct { int32_t x; int32_t y; } Point;

int main(void) {
    TSC_INIT();
    Point p = {0};
    p.x = 10;
    p.y = 20;
    return 0;
}
```

### Ограничения

- **`new` без аргументов** — `new Point(10, 20)` без объявленного `constructor` → `E415` (аргументы не отбрасываются молча; TS: "Expected 0 arguments, but got 2"); рабочая форма — `new Point()` + присваивание полей (#235)
- **Нет методов** (кроме `constructor`) — компилятор выдаёт ошибку если класс содержит не-конструктор методы
- **Нет интерфейсов** (no vtable) — `Point` не может реализовывать интерфейсы
- **Нет `@pool`/`@heap`** — `@struct` исключает другие декораторы аллокации
- **Все платформы** — на desktop `@struct` компилируется в тот же inline-стиль, семантика одинаковая: только данные, no vtable, запрет методов (#236; ранее — E304)

### Когда использовать

- Маленькие POD-типы (Point, Color, Matrix)
- Когда нужна максимальная производительность (no function call overhead)
- Когда объекты всегда живут короткое время (на стеке)

---

## `@pool(N)` — статический пул объектов

Декоратор `@pool(N)` создаёт **статический пул из N слотов в BSS** для размещения объектов. На embedded — единственный способ динамически создавать объекты без heap. На desktop — детерминированная альтернатива heap malloc (для mission-critical потоков, real-time систем).

### Синтаксис

```typescript
@pool(4)
class Gem { value: i32; }

// Используется через new (как обычный класс)
let g = new Gem(42);
g.value = 99;
drop(g); // явное освобождение слота — g = NULL, повторное чтение → E002
         // (или auto-drop при выходе из scope)
```

### C-вывод

```c
// В BSS сегменте
static Gem _gem_pool[4];
static uint8_t _gem_pool_mask = 0;  // bitmask (uint8/16/32/64 в зависимости от N)

// #399: ссылка на пул-объект — обычный Gem* (nullable pointer, NULL-or-owns),
// та же форма, что у @heap; отдельного opt_ref-обёртки больше нет
static Gem *Gem_alloc(void) {
    for (int _i = 0; _i < 4; _i++) {
        if (!(_gem_pool_mask & ((uint8_t)1 << _i))) {
            _gem_pool_mask |= ((uint8_t)1 << _i);
            return &_gem_pool[_i];
        }
    }
    return NULL;
}

static void Gem_drop(Gem *self) {
    if (self) _gem_pool_mask &= ~((uint8_t)1 << (self - _gem_pool));
}
// Класс с owned-полями (string, value-класс, массив): деструктор всегда,
// память по стратегии — `if (self) { Gem_free(self); <сброс бита>; }`
// (правило «пустое тело → нет функции»: класс без owned-полей не получает X_free)

// new зеркалит @heap (#399 ст. 2): после NULL-чека слот инициализируется
// всегда — `*_pool_0 = Gem_new(...)` при конструкторе (zero-arg включительно)
// или `*_pool_0 = (Gem){0}` без него: повторно занятый слот свежий
```

### Move semantics

```typescript
let a = new Gem(42);
let b = a; // Move: a → b, a становится null
// a.value // ❌ Ошибка компиляции (E002: use of moved value)
```

C-вывод:

```c
Gem *a = Gem_alloc();
a->value = 42;

Gem *b = a;  // pointer copy
a = NULL;    // zero-out source
```

### `drop()` — явное освобождение (универсальный statement)

`drop(x)` — statement-builtin (#399 ст. 2, дизайн-док §5): работает одинаково для `@heap` и `@pool` — «деструктор всегда, память по стратегии», затем переменная **потребляется** (consume, как move):

```typescript
let g = new Gem(42);
drop(g);
// g == null; чтение g.value — ❌ E002: use of moved value: "g"
```

C-вывод — точка смерти + nullout; авто-дроп на выходе из scope видит consumed и не делает ничего (двойного освобождения нет):

```c
Gem_drop(g);      // @pool: X_free(self) при owned-полях + сброс бита маски
g = NULL;

if (it != NULL) { Item_free(it); tsc_free(it); }  // @heap: деструктор + free
it = NULL;
```

Формы, которые не компилируются (`E416`):

- `let b = drop(a);` — drop возвращает void, только statement-позиция
- `a.drop()` / `Spark.drop(a)` — drop это свободная builtin-функция, не метод и не статик
- `drop(this.field)`, `drop(arr[0])` — аргумент должен быть именем локальной переменной
- `drop(v)` для не-ownership типов (стек-значение, `Arc`, `Ref`) — drop освобождает владение

### Drop-on-overwrite — переприсваивание владельца-локали (#399 ст. 2 §5.2)

Каждое переприсваивание owning-локали `@heap`/`@pool` — точка смерти для её **старого** значения (дизайн-док §5.2). Три формы:

- `h = new Box(…)` — старый блок/слот освобождается, новый становится собственностью локали (auto-drop на выходе из scope работает для нового значения)
- `h = null` — старое значение освобождается, локаль становится `NULL` (auto-drop на выходе — no-op)
- `b = a` (move) — старое значение `b` освобождается до присваивания moved-in указателя

Порядок drop-old относительно RHS различается по стратегии:

```c
// @pool: drop-old ДО аллокации RHS — пул конечный ресурс,
// `p = new P()` на последнем занятом своём слоте не должен падать в pool-full:
Slot_drop(p);
Slot *_pool_1 = …; …            // alloc RHS
p = _pool_1;

// @heap: RHS-first — сначала аллокируется новый блок (строки RHS выше),
// потом освобождается старый, затем store (как field-интерцептор):
if (h != NULL) { Box_free(h); tsc_free(h); }
h = _heap_2;
```

Параметры функций владельцами не являются (значение остаётся у вызывающего) — для них переприсваивание не эмитит drop-old.

### Pool-full → exception (не panic)

```typescript
try {
    let g = new Gem(42);
} catch (e) {
    // обработка pool-full
}
```

### Рекурсивные типы через `@pool`

Pool решает проблему рекурсивных структур на embedded (tree, linked list, graph) без malloc:

```typescript
@pool(16)
class HeavyNode {
    data: string;
    next: HeavyNode | null;  // HeavyNode* next в C — указатель на слот пула
}

let root = new HeavyNode("root");
let child = new HeavyNode("child");
child.next = root;
```

### Ограничения

- **N ≤ 64** — компилятор выдаёт ошибку для N > 64
- **Работает на всех платформах** — desktop (детерминированный пул) и embedded (BSS)
- **Pool-full** — обрабатывается через try/catch или throws-функции (Result-based error)
- **Drop** — explicit `drop(g)` (консюмит: `g = NULL`, re-read → `E002`, см. выше) или auto-drop при выходе из scope (с проверкой `_moved`)

### Когда использовать

- Объекты, которые создаются/уничтожаются часто (particle systems, scene graph nodes)
- На embedded: единственный способ динамических объектов
- На desktop: real-time потоки, где malloc недопустим

---

## `@arena(name)` — арена (#399 stage 3)

`@arena(name)` (#399 ст. 3, дизайн-док §3.2/§4/§5) размещает объекты класса в **именованной арене**: `new X()` двигает курсор арены `name` на `sizeof(X)` и инициализирует блок. Отдельный `free` блока невозможен by design — память возвращается целиком `name.reset()`.

**Смерть = деструктор всегда, блок никогда** (§5): в каждой точке смерти (scope exit, `drop()`, drop-on-overwrite) арена-слот вызывает `X_free(ptr)` — release owned-полей (string, nullable-владельцы, массивы), но НЕ `tsc_free`/pool-free блока. Класс без owned-полей (POD) не получает `X_free` вовсе — точка смерти эмитит **ноль инструкций**: `{0}`-литерал, выход из scope, ничего.

### Синтаксис

```typescript
@arena("frame")
class Particle { x: i32; constructor(v: i32) { this.x = v; } }

let frame = Arena.new(4096);
const p = new Particle(1);       // bump из frame
// scope exit: Particle_free(p) — если бы были owned-поля; блока не касается
frame.reset();                   // вся память фрейма — назад
```

### C-вывод

```c
// класс переиспользует heap-представление: X* ctype, доступ p->f, move/E002
Particle *_arenaobj_0 = (Particle *)tsc_arena_alloc(&frame, sizeof(Particle));
*_arenaobj_0 = Particle_new(1);
Particle *p = _arenaobj_0;
// scope exit (класс с owned-полями):
if (p != NULL) { Particle_free(p); }   // только деструктор, без tsc_free
```

### Разрешение имени на new-сайте

Имя из `@arena(name)` резолвится лексически (`ctx.lookup`) в каждом `new X()`:

| Байндинг | C-форма | Правило |
|---|---|---|
| `let/const frame = Arena.new(N)` (локаль/глобаль) | `&frame` | bump по значению-курсору |
| module-level `frame` в модуле / импорт `frame` (#402) | `&<prefix>_frame` | глобал переименован — C-имя через `_cAlias` символа (тот же механизм, что Ident-эмиссия) |
| параметр `Mut<Arena>` (`Arena *`) | `frame` | уже указатель |
| параметр `Ref<Arena>` (`const Arena *`) | — | `E412`: аллокация мутирует курсор |
| by-value параметр `Arena` | — | `E412`: bump копии курсора развёл бы аллокации |
| нет байндинга / не-Arena тип | — | `E412` |

**Модульность (#402).** Арена — обычный module-level value: модуль-владелец объявляет и экспортирует её, импортёры резолвят имя через import, и все видят **ту же** арену (C-глобал по ссылке, не копию). Класс с `@arena(name)` может жить в другом модуле, чем арена. `reset()` — у владельца (напрямую или через экспортированную функцию-обёртку); время жизни не проверяется (reset раньше смерти объектов — UB, ответственность программиста). Детали — [12-modules.md](../12-modules/12-modules.md) «Арена в модулях».

Тексты (`E412`): `@arena("nope") names no binding in this scope — declare 'const nope = Arena.new(N)' or pass it as a 'Mut<Arena>' parameter before "new X()"` · `"frame" is a by-value Arena parameter — allocations must go through the caller's arena; pass it as 'Mut<Arena>'` · `"frame" is a Ref<Arena> — allocations mutate the cursor; pass it as 'Mut<Arena>'` · `@arena("nope") must name an Arena binding — "nope" is int32_t, not Arena; use 'const nope = Arena.new(N)'`.

OOM арены — `panic[E403]` в runtime (fail-fast, как все runtime-аллокации): `new X()` арены — **не** throws-путь, try/catch не нужен (в отличие от `@pool`).

### Move / drop / точки смерти

Представление переиспользывает heap-механику (`_isHeap`): pointer copy + `a = NULL`, use-after-move → `E002`, `drop()` и drop-on-overwrite работают. Матрица точек смерти (§5.2) — early `drop()`, auto-drop, drop-on-overwrite, E002-after-drop — арена-колонка идентична heap, кроме смерти: `X_free` без освобождения блока (POD — пусто). Значение `Arena` и `reset()/used()` — см. [14-stdlib.md](../14-stdlib/14-stdlib.md) «Arena».

### Каскады

- Nullable-поле арена-класса: `if (self->f != NULL) { X_free(self->f); }` — деструктор without tsc_free (POD-поле — строки нет вовсе).
- Массив `Array<@arena X>`: free-макрос элемента — `X_free(elem)` для owned, POD-элемент — пустое тело цикла.

### Ограничения (`E412`)

- Ось аллокации одна: `@arena` + `@heap` / `@pool` / `@struct` → `mutually exclusive`
- Наследование запрещено: `@arena class cannot have inheritance (no @arena + extends)`
- Имя обязательно: `@arena requires a name; use @arena("frame") — the name of an 'Arena.new(N)' binding`
- `reset()` мутирует: by-value `Arena`-параметр и `Ref<Arena>` → `E412` (см. 14-stdlib)

---

## `@alloc(strategy, size?, name?)` — универсальная форма аллокации

`@alloc` (#399 ст. 2, дизайн-док §3.2) — универсальная запись выбора стратегии: strategy — параметр с закрытым множеством значений. Десугарится в сахарные декораторы, C-вывод идентичен:

```typescript
@alloc(strategy: "heap")              // ≡ @heap
@alloc(strategy: "pool", size: 4)     // ≡ @pool(4)
@alloc(strategy: "arena", name: "f")  // ≡ @arena("f")  — stage 3
```

- Аргументы — **только именованные** (`strategy:` / `size:` / `name:`); позиционная форма — `E412`
- Валидация (`E412`): strategy — закрытое множество (`heap` | `pool` | `arena`); `size` только с `pool` (и для него обязателен); `name` только с `arena` и для него обязателен — `@alloc(strategy: "arena") requires name: "…"; use @alloc(strategy: "arena", name: "frame")`
- Ось аллокации одна: `@alloc` не комбинируется с `@heap`/`@pool`/`@struct` (`E412`)
- Гейт платформ наследуется от десугара: `strategy: "heap"` на `allocator: "static"` → `E301`
- Сахара остаются валидными навсегда (zero breaking)

Матрица точек смерти (§5.2) — early drop / auto-drop / drop-on-overwrite / E002-after-drop — работает на универсальной форме так же, как на сахарной.

---

## `@heap` — heap-аллокация классов

Декоратор `@heap` создаёт класс с **heap-аллокацией через `malloc`/`free`**. Используется для сложных динамических структур (деревья, графы, циклические ссылки) на desktop.

### Статус

**Реализовано** (Шаг 2, коммит `cc97b2e`). Компилятор автоматически:
- Генерирует единственную drop-функцию `X_free()` (#394 Ф3: `X_destructor` ликвидирован) — release string-полей + каскад по nullable-полям @heap-классов (#392). Правило «пустое тело → нет функции и нет вызова»: класс без owned-полей не получает `X_free`, точка смерти эмитит только `tsc_free(block)`
- Emit `*_constructor()` wrapper поверх `*_new()`
- Auto-malloc на `new X()`, auto-free на scope exit + явный `drop(x)` statement (#399 ст. 2, общий с `@pool`)
- Move semantics с `a = NULL` zero-out
- Use-after-move detection (E002)
- Владение значением в указательном поле: drop переносится на владельца-поля (#359 п.2, см. ниже)

### Синтаксис

```typescript
@heap
class HeavyNode {
    data: string;
    next: HeavyNode | null;  // HeavyNode* в C
}

let child = new HeavyNode("child");
child.next = new HeavyNode("grand-child");  // владение — у поля (см. ниже)
```

### C-вывод

```c
typedef struct HeavyNode HeavyNode;
struct HeavyNode { String data; HeavyNode *next; };

static void HeavyNode_free(HeavyNode *self) {
    if (!self) return;
    tsc_string_release(self->data);
    if (self->next != NULL) { HeavyNode_free(self->next); tsc_free(self->next); }
}

void _tsc_main(void) {
    HeavyNode *_heap_0 = (HeavyNode *)tsc_malloc(sizeof(HeavyNode));
    *_heap_0 = (HeavyNode){0};
    HeavyNode *child = _heap_0;

    HeavyNode *_heap_1 = (HeavyNode *)tsc_malloc(sizeof(HeavyNode));
    *_heap_1 = (HeavyNode){0};
    child->next = _heap_1;

    // Auto-drop при выходе из scope: только корень — X_free
    // рекурсивно освобождает nullable-поля (#392)
    if (child != NULL) { HeavyNode_free(child); tsc_free(child); }
}
```

### Move semantics

```typescript
let a = new HeavyNode("data");
let b = a;  // Move: pointer copy + a = NULL (zero-out)
a.value // ❌ use of moved value: "a" (E002)
```

Move из `const` запрещён так же, как для структур: `E003` (в strict mode —
`W008` с пометкой binding как moved). Дроп-цель одна — либо
локаль, либо поле/move-цель.

### Владение heap-значением в указательном поле (#359 п.2)

`X_free` `@heap`-класса **каскадирует** по указательным полям (nullable
`X | null` → `X*`, #392): `if (self->next != NULL) { X_free(self->next);
tsc_free(self->next); }` — той же формой, что `_free`-каскад стековых классов
(#359 п.1). Прежнее значение, присвоенное такому полю, не имело дроп-цели
вообще — детерминированная утечка; #359 п.2 закрывал её field-entry
регистрацией с освобождением **до** владельца на каждый хоп, а #392 свёл
освобождение к корню: block-exit эмитит только `X_free(owner);
tsc_free(owner)` — `X_free` рекурсивно освобождает цепочку любой глубины
(клон-цепочки из `X_clone`-рекурсии больше не утекают). Field-entry
регистрация сохраняется для drop-on-overwrite и отслеживания эскейпов.

Правила по виду RHS (`owner.field = rhs`, поле — `X*` @heap-класса):

| RHS | Семантика | Что эмиссия |
|---|---|---|
| `new X()` (fresh) | поле владеет | регистрация `owner->field` в кадре владельца (для drop-on-overwrite); при повторном присваивании в тот же путь — drop старого значения до нового assign; освобождение при выходе из scope — через `X_free` владельца |
| heap-локаль | **move** | проверки как у move-присваивания: `E002` если уже moved, `E003`/`W008` если `const`; источник помечается moved, `let`-источник затирается `x = NULL;` **после** строки присваивания |
| корень пути (`a.next = a`) | self-assign | только разрегистрация entry — ничего не эмиссится |
| прочее (выражение, non-heap) | без владения | прежнее поведение — только присваивание |

Перезапись и пере-владение:

- присваивание в **тот же путь** (`a.next = …`) дропает старое значение поля до нового assign;
- присваивание в **путь-префикс** (`a = …`, где зарегистрировано `a->next`) снимает все вложенные регистрации (значение утекло вместе с владельцем — получатель не знает о поле);
- **эскейп владельца** (`return a`, move `b = a`) подавляет дропы его полей — вместе с дропом самой локали: значение уходит получателю целиком, поле доступно получателю (`a->next`), освобождать его в исходной функции нельзя (UAF).

Консервативность (краевые случаи — в пользу звука):

- регистрация выполняется только когда entry самого владельца лежит во **внутреннем кадре** (вложенный блок/if/loop → skip регистрации; утечки больше нет — `X_free` владельца каскадит поле в любом случае, никогда не возникает ложный free);
- условное присваивание (`if (c) a.next = new X();`) не регистрирует — но дроп происходит при смерти владельца через `X_free`-каскад (#392).

Тестирование: desktop-runtime ведёт счётчик живых блоков — `tsc_debug_live_heap()`
(inline-обёртки `tsc_malloc`/`tsc_free`; embedded-таргет сохраняет zero-cost
макросы). Паттерн — отдельная `work()`-функция, счётчик печатается в `main`
после её завершения (клинапы эмиссятся в конце блока, после всех строк).

### Рекурсивные поля и value-циклы (E129)

Поле **по значению** встраивает хранилище внутрь владельца — это обычное
класс-поле и nullable-поле примитива/строки (`i32 | null` оборачивается в
value-структуру `opt_i32`). Nullable-поле пользовательского класса значением
не является — оно компилируется в указатель `X*` (см. «Nullable-поля
пользовательских классов», #359 п.1). Цикл **value**-полей требует
бесконечного хранения и ранее компилировался молча в невалидный C. Теперь —
`error[E129]`:

```typescript
class Node { next: Node; }           // ❌ error[E129]: value cycle
class A { b: B; }
class B { a: A; }                    // ❌ error[E129]: A -> B -> A
class L { t: L | null; }             // ✅ поле — L*, рекурсия легальна
class P { q: Q | null; }
class Q { p: P | null; }             // ✅ взаимная рекурсия через указатели
```

Обратное ребро должно идти через указатель: nullable-поле пользовательского
класса (`X*`, #359 п.1), `@heap` (поле становится `X*`), `Ref<T>` / `Arc<T>` /
`Weak<T>` или коллекция (`T[]`). Ациклическая вложенность
по значению остаётся легальной. E129 гарантирует DAG value-зависимостей —
компилятор эмитит struct-typedef'ы классов в топологическом порядке по этим
рёбрам (стабильная сортировка: при уже валидном порядке исходников вывод
байт-в-байт прежний; класс с value-полем, объявленным раньше зависимого
класса, переставляется автоматически, #375). `X_free` `@heap`-класса освобождает
собственные ресурсы узла (строки — по значению handle, без `&`) и **каскадирует**
по nullable-полям @heap-классов (#392): `X_free(field); tsc_free(field)`
под null-guard, взаимная рекурсия — через forward-прототип (см. «Владение
heap-значением в указательном поле», #359 п.2).

### Самоссылочный массив в поле → forward-typedef (#388)

Коллекция (`kids: Node[]`) — легальное обратное ребро, но у неё свой
порядковый подвох: `Array_Node` ссылается на `Node *data`, а typedef
массива эмитится в момент резолва типа поля — **до** определения самого
класса. Раньше это молча давало невалидный C (`Array_Node` до `Node`).
Теперь компилятор предваряет определение парой forward-declaration +
named-struct (#388 баг 1):

```typescript
class Node { v: i32; kids: Node[]; }
```
```c
typedef struct Node Node;                                              // forward
typedef struct { Node *data; size_t length; size_t capacity; } Array_Node;
struct Node { int32_t v; Array_Node kids; };                          // named-struct
```

Механизм покрывает все четыре варианта: прямую самоссылку (`kids: Node[]`),
вложенную (`grid: Node[][]`), ссылку из более раннего класса
(`class Box { kids: Node[]; }` до `Node` — forward вставляется перед уже
эмитированным `Array_Node`) и generic-инстанциацию (`Tree<T> { kids:
Tree<T>[]; }` → `Tree_i32` той же двухчастной формой; монорфизация
регистрируется в таблице классов компилятора). Пуш в поле класса с
элементом-классом гарантирует пару макросов `tsc_array_free_X` /
`tsc_array_push_X` в точке вызова — раньше они полагались на порядок
регистрации классов и могли вообще не эмититься.

### Nullable-поля пользовательских классов → X* (#359 п.1)

Nullable-поле **пользовательского** (не `@heap`) класса компилируется в
указатель — heap-косвенность, рекурсия без `@heap` легальна:

```typescript
class Node { value: i32 = 0; next: Node | null = null; }
```
```c
struct Node { int32_t value; Node *next; };
```

Локали и параметры того же типа `X | null` остаются value-обёрткой `opt_X`
(embedded-дружелюбно) — в `X*` превращается только **поле**. Nullable-поля
примитивов, строк, коллекций, кортежей и type-алиасов сохраняют `opt_`.
Обёртки `Ref<T>` / `Arc<T>` / `Weak<T>` (в т.ч. nullable) в механизм не
попадают — у них своя модель указателей.

Контракт владения: поле есть `NULL` **или** владеет своим malloc-блоком.

- чтение — авто-стрелка: `a.next!.value` → `a.next->value`; сравнение
  `a.next != null` → `a.next != NULL`;
- `a.next = null` → drop старого значения под null-guard (`X_free(a.next);
  tsc_free(a.next)`) + `= NULL`;
- `a.next = new X(…)` → malloc-блок (`X *_heap_N`, инициализация через
  конструктор или литерал полей), drop старого, `a.next = _heap_N`;
- перезапись (`a.next = new X()` повторно) дропает старое значение до assign;
- деструктор владельца каскадирует рекурсивно:
  `if (self->next != NULL) { Node_free(self->next); tsc_free(self->next); }`;
  взаимная рекурсия `X_free`/`Y_free` — через forward-прототип.

Ограничения:

- любое другое RHS (локаль, выражение, self-assign `a.next = a.next`) —
  `error[E422]`: присваивать в nullable-поле можно только `new` или `null` —
  владение блоком однозначно, тихих алиасов нет;
- `allocator: "static"` + `a.next = new X()` — `error[E423]`: heap-косвенность
  недоступна (паритет с `@heap` на static);
- явный конструктор с параметром `Node | null` и `this.next = next` внутри —
  E422 (параметр — opt_-значение, не блок): блок в поле кладёт только
  присваивание `new`/`null`.

Деструкторная логика ровно как у полей `@heap`-классов (#359 п.2), но
блок выделяется в точке присваивания и каскад всегда статичен — поле
принадлежит ровно одному владельцу.

### Неизвестные члены класса (E130)

Доступ к члену (чтение или присваивание) на значении, чей класс известен
статически, должен называть объявленный член этого класса: собственное поле,
унаследованное от `Error`/throws-класса (`message`), тег discriminated union,
метод или элемент enum'а. Ранее такой доступ эмитился молча в невалидный C
(`a->next` → «no member named next», #359 п.3). Теперь — `error[E130]`:

```typescript
class Node { value: i32; }
const a = new Node();
a.next = a;            // ❌ error[E130]: class 'Node' has no member 'next'
console.log(a.valuee); // ❌ error[E130]: class 'Node' has no member 'valuee'
                       //    = help: did you mean 'value'?
```

Проверка идёт по ctype на всех маршрутах эмиссии member-доступа: обычные
классы и fallback dot/arrow, `@heap`- и `@pool`-указатели (обе ветки —
sym-флаг и `X *`), closure-env слоты, catch-alias'ы (`TscError`
принимает только `message`) и присваивание (`a.bogus = …`). Классы, не
зарегистрированные в реестре, проверку пропускают — E130 не даёт ложных
срабатываний на builtin-типах. Nullable-поля `X*` описаны в отдельной секции
«Nullable-поля пользовательских классов» (#359 п.1).

### Когда использовать

- Рекурсивные типы с неизвестной глубиной (деревья, связанные списки — цепочки `a.next = new X()`)
- Объекты, время жизни которых выходит за рамки scope
- Циклические ссылки — только через `Arc<T>`/`Weak<T>` (одиночное владение полем — move, не alias; #359 п.2)

### Альтернативы

- **`@pool(N)`** — для embedded и real-time desktop (детерминированный пул, N ≤ 64)
- **`class` default** — для value types на стеке (самый быстрый)

### Ограничения

- **Только `allocator: "heap"`** — на `allocator: "static"` → compile error
- **Без наследования** — `@heap` + `extends` → compile error
- **Не совместим с `@pool`/`@struct`** — `@heap` исключает другие декораторы аллокации
- **`Array<@heap-класс>`** — поддержан (#361): элементы `X *`, массив владеет аллокациями (см. 08-arrays-ownership.md)
- **Move from const** — `E003` (strict mode: `W008`), zero-out только у `let`; marking binding как moved исключает двойной free

---

## `@static class field` — статическое поле класса *[NOT YET IMPLEMENTED]*

Декоратор `@static` на поле класса создаёт **одно статическое поле на класс** (не per-instance), размещённое в BSS. Все экземпляры класса разделяют это поле.

### Синтаксис

```typescript
class Counter {
    @static instances: i32 = 0;  // BSS, одно на класс
    
    constructor() {
        Counter.instances = Counter.instances + 1;
    }
}

let c1 = new Counter();
let c2 = new Counter();
// Counter.instances == 2
```

### C-вывод

```c
typedef struct Counter Counter;  // opaque (нет per-instance полей)
static int32_t Counter_instances = 0;

void Counter_constructor(Counter* self) {
    Counter_instances = Counter_instances + 1;
}
```

### Ограничения

- **Инициализатор обязателен** — `@static field` должно иметь начальное значение (compile-time constant)
- **Доступ через `ClassName.field`** — не через `instance.field` (хотя TS может разрешать оба)
- **`@readonly` совместим** — `@static readonly` создаёт compile-time константу

### Когда использовать

- Счётчики экземпляров
- Кеши, разделяемые между всеми экземплярами
- Конфигурация класса (defaults, feature flags)

---

## `@readonly` class field

Декоратор `@readonly` на поле класса делает поле **неизменяемым после инициализации в конструкторе**. После выхода из конструктора — только чтение.

### Синтаксис

```typescript
class User {
    @readonly id: i32;
    name: string;
    
    constructor(id: i32, name: string) {
        this.id = id;     // OK: инициализация в конструкторе
        this.name = name;
    }
}

let u = new User(42, "Alice");
// u.id = 100;          // ❌ Ошибка компиляции (E00X: cannot assign to readonly field)
console.log(u.id);       // OK: чтение
```

### C-вывод

```c
typedef struct { const int32_t id; String name; } User;
```

`const` в C гарантирует, что компилятор C тоже запретит мутацию.

### Ограничения

- **Инициализация только в конструкторе** — после конструктора поле неизменяемо
- **`@readonly` + `@static` совместимы** — статическое readonly поле = compile-time константа
- **`@readonly` на параметрах запрещён** — параметры по определению `let`

### Когда использовать

- Идентификаторы (id, uuid)
- Константы уровня экземпляра
- Immutability pattern (immutable objects)

### Почему так

Move semantics = zero-cost abstraction. Нет refcount, нет runtime overhead. Один владелец = один destructor call. Borrow (Ref/Mut) = pointer — нулевой overhead, но compile-time guarantee безопасности.
