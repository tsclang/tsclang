# 05b — Arc\<T\> и Weak\<T\>: ARC ownership

> Spec status: unverified · #205, #413, #416

`Arc<T>` и `Weak<T>` — не отдельные типы данных, а модификаторы схемы владения. Применяются только к классам (и массивам классов). Desktop-only: нет heap → нет ARC → нет shared ownership.

### Arc\<T\> — ARC ownership

Объект создаётся с аннотацией `Arc<T>`, после чего все присваивания — retain/release.

```typescript
let node: Arc<Node> = new Node();  // refcount = 1
```

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `let b = a` / `let b: Arc<T> = a` (#414) | ARC Retain | `Node *b = tsc_arc_retain(a);` + cleanup: `tsc_arc_release(b);` |
| `const b = a` / `const b: Arc<T> = a` (#414) | ARC Retain | `Node *b = tsc_arc_retain(a);` + cleanup: `tsc_arc_release(b);` |
| `b = a` (reassign) | ARC Retain | retain new + release old + assign |
| `x = new T(...)` / `x = new Arc<T>()` (reassign, #457) | Drop-old + новый блок | alloc в temp + ctor/дефолты + drop-old + assign |
| `x = mk()` / `x = a.clone()` (reassign, #457) | Drop-old + transfer | drop-old + assign (результат уже `refcount = 1`, без retain) |
| `y = o.inner` (reassign, #457) | Заём | drop-old + assign без retain; cleanup слота снимается — слот перестаёт владеть (как init-поза заёма выше) |
| `x = null` (reassign, #457) | Drop-old | drop-old + `x = NULL;` — слот перестаёт владеть |
| `a.clone()` / `structuredClone(a)` | **Deep copy** — новый Arc, не retain (#387) | `Counter *b = Counter_clone(a);` — `tsc_arc_alloc` + копия полей, `refcount = 1`; требует `implements Clone` (см. [04-clone.md](04-clone.md)) |

Инферред-биндинги (без аннотации типа) владеют ссылкой наравне с аннотированными (#391):

| Паттерн (инферред) | Семантика | C-вывод |
|--------------------|-----------|---------|
| `let b = a` (источник уже Arc) | ARC Retain | `Node *b = tsc_arc_retain(a);` + cleanup: `tsc_arc_release(b);` |
| `let a = mk()` (fn возвращает `Arc<T>`) | Владение результатом | `Node *a = mk();` + cleanup: `Node_free(a); tsc_arc_release(a);` |
| `let c = a.clone()` / `structuredClone(a)` | Владение свежим блоком | `Node *c = Node_clone(a);` + cleanup: `Node_free(c); tsc_arc_release(c);` (клон глубоко копирует owned-ресурсы — у клона свои) |
| `let y = a.field` / `let e = arr[i]` | **Заём** — копия хендла, владелец жив | `Node *y = a->field;` — без cleanup |

**Правило смерти слота (#394).** Каждая точка смерти Arc-слота, владеющего единственной ссылкой, дропает pointee по конвенции primary-slot: `X_free(p); tsc_arc_release(p)` — `X_free` каскадом освобождает ресурсы самого класса (string/array/nested-class/weak/arc-поля), а голый `tsc_arc_release` остаётся только когда классу нечем владеть (нет `X_free` — нет и вызова). Точки: объявление слота, reassign (drop-old), выход из блока, unwrap throws-результата в `try`-ok-ветке, `w.upgrade()` во временный слот, отброшенное значение value-arm Result, копия-retain. Retain-копии (`let b = a`) регистрируют только `tsc_arc_release` — чужая ссылка не даёт права разбирать pointee.

**Состояния владения слота и ресинк cleanup (#457).** Reassign-поза меняет не только значение, но и состояние владения слота, а с ним — форму его scope-cleanup (пере-регистрируется на каждую смену, «resync»):
- **primary** — слот владеет единственной ссылкой (init из `new`/`mk()`/`clone()`/unwrap): cleanup `X_free(x); tsc_arc_release(x)`, drop-old по конвенции primary;
- **share** — retain-копия (`let b = a`, `x = y`): cleanup `tsc_arc_release(x)`, drop-old — только release (ресурсы pointee принадлежат primary-владельцу);
- **borrow** — заём (`y = o.inner`, `x = null`): cleanup отсутствует, drop-old нечего дропать — слот перестал владеть.
Последующие reassign-позы переводят слот между состояниями (primary → share → primary → borrow — пин-кейс `arc-reassign-ownership-walk`); самоприсваивание `x = x` безопасно: retain идёт до drop-old.

C-квалификатор `const` на Arc-биндингах не эмитится: `tsc_arc_release` декрементирует `_refcount` pointee, а const-указатель делает его read-only. Семантическая константность `const` (запрет переприсваивания) проверяется на уровне TSClang.

### Arc-поля классов (#394)

Поле класса с типом `Arc<T>` (включая `Arc<T> | null`) — слот, владеющий arc-блоком:

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `o.f = new T(args)` (в т.ч. в конструкторе) | Новый блок, ctor внутри | `T *blk = tsc_arc_alloc(sizeof(T)); *blk = T_new(args);` + drop-old + `o.f = blk;` |
| `o.f = new Arc<T>()` / `o.f = new T()` (без ctor) | Новый блок + дефолты полей | `tsc_arc_alloc` + явные присваивания полей с инициализаторами |
| `o.f = other.f` / `o.f = handle` | Retain | `if (rhs) tsc_arc_retain(rhs);` + drop-old + assign — источник сохраняет свою ссылку |
| `o.f = null` (nullable-поле) | Drop-old | drop-old + `o.f = NULL;` |
| `o.f = mk()` (свежий RHS) | Transfer | drop-old + assign (RHS считается fresh/owned) |
| Смерть владельца | Каскада | `Owner_free`: `if (self->f != NULL) { T_free(self->f); tsc_arc_release(self->f); }` |
| Копия владельца (`Owner` по значению) | Retain полей | `if (v.f) tsc_arc_retain(v.f);` |

Drop-old везде — конвенция primary-slot, NULL-guarded (`tsc_arc_release` не NULL-safe): конструктор начинает с zeroed-поля. Присваивание в nullable-поле без старого значения не платит за проверку лишний раз — guard дешёвый и всегда корректный.

### Arc-классы: `@heap` + Arc-маркирование (#416)

`@heap`-класс, чьё имя встречается в сильном `Arc<...>` (аннотация слота/поля/элемента массива, `new Arc<...>`), становится **arc-marked** — компилятор переключает его на arc-модель глобально: owning-аллокаций этого класса больше не существует. Класс получает `_refcount`/`_weakcount`-префикс в struct, `new Node(...)` аллоцирует через `tsc_arc_alloc`, а имя класса в аннотациях означает хендл (`Node *`): `Arc<Node>` и `Node` — один и тот же тип, второй звезды (и неоднозначности #413) просто нет.

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `let a: Node = new Node(41)` | Primary-слот arc-хендла | `Node *a = _tsc_arc_N;` (блок: `tsc_arc_alloc` + `Node_new` + `_refcount = 1`) + cleanup `Node_free(a); tsc_arc_release(a)` |
| `let b: Node = a` | Retain (share) | `Node *b = tsc_arc_retain(a);` + cleanup `tsc_arc_release(b)` |
| `let kids: Arc<Node>[] = []` | Массив arc-хендлов | `Array_Node__` (указательная форма элемента), `tsc_array_free_Node__`: `if (data[i]) { Node_free(data[i]); tsc_arc_release(data[i]); }` — как `Arc<plain>[]` (#405) |
| `kids.push(b)` | Retain на push | `tsc_array_push_Node__(&kids, (b && tsc_arc_retain(b), b))` — borrowed-аргумент сохраняет свою ссылку |
| `let x: Arc<Node> = ...` | Синоним `Node` | тот же `Node *` — E106 не выдаётся |

Маркирование — свойство всей единицы трансляции: если класс arc-marked, то и слоты с «простым» именем `Node` разделяют владение (retain-копия; без retain двойной free ловится [R]-прогоном). Обратное верно: `@heap`-класс, нигде не упомянутый в `Arc<...>`, сохраняет owning-семантику (move + `X_free`/`tsc_free`, см. [04-heap.md](04-heap.md)) — `let b: Node = a` для него остаётся move-проверками E002/E003. Пин-кейсы: `04-ownership/arc/arc-class-array`, `arc-class-slot`.

### Weak\<T\> — weak reference

Weak reference на Arc-объект. Не увеличивает refcount, не удерживает от освобождения.

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `let w = a` (где `a: Weak<T>`) | Copy weak pointer | `Node *w = a;` (без retain/release) |
| `const w = a` | Copy weak pointer | `const Node *w = a;` |
| `w = a` (reassign) | Copy weak pointer | `w = a;` |

Dereference — тип всегда `T | null` (объект мог быть освобождён):

| Паттерн | Семантика | C-вывод |
|---------|-----------|---------|
| `w?.method()` | Conditional call | `w != NULL ? Node_method(w) : NULL` |
| `w ?? default` | Fallback | `w != NULL ? w : default` |
| `if (w != null) { w.method() }` | Narrowing | Внутри блока `w` — `Arc<T>` (non-null) |

### Upgrade Weak → Arc

```typescript
let s: Arc<Node> = w;   // ❌ нельзя — weak может быть dangling
if (w != null) {
    let s: Arc<Node> = w;  // ✅ после narrowing — w считается живым
}
```

Null-check = проверка что объект ещё жив (`_refcount > 0`). После narrowing компилятор считает `w` живым `Arc<T>`.

### Разрыв циклов

```typescript
class Node {
    next: Arc<Node>;
    prev: Weak<Node>;    // weak — цикл разорван
}

let a: Arc<Node> = new Node();
let b: Arc<Node> = new Node();
a.next = b;    // retain(b) → refcount(b) = 2
b.prev = a;    // weak — refcount(a) не растёт
```

### Поведение внутри функций

**Arc — передача в функцию:** pointer, refcount не меняется при передаче параметра:

```typescript
function share(node: Arc<Node>): void {
    // node передан как pointer, refcount не меняется (already shared)
}
```

```c
void share(Node *node) { /* pointer, refcount не трогаем */ }
```

Retain/release происходят при присваивании, не при передаче параметра. Если функция сохраняет `node` в поле или глобал — retain происходит в момент присваивания.

**Arc — return:** retain на return path:

```typescript
function getShared(): Arc<Node> {
    return globalNode;
}
```

```c
Node *getShared() {
    Node *_r = globalNode;
    tsc_arc_retain(_r);
    return _r;
}
```

**Weak — передача в функцию:** weak pointer как обычный pointer:

```typescript
function check(w: Weak<Node>): void {
    if (w != null) {
        // narrowed — w живой
    }
}
```

```c
void check(Node *w) {
    if (w != NULL && w->_refcount > 0) {
        // объект жив
    }
}
```

**Weak — return:** weak pointer возвращается как есть, без retain:

```typescript
function getPrev(node: Arc<Node>): Weak<Node> {
    return node.prev;
}
```

```c
Node *getPrev(Node *node) { return node->prev; }
```

### Desktop vs Embedded

| Аспект | Desktop | Embedded |
|--------|---------|----------|
| `Arc<T>` | Доступен (ARC через `_refcount` в объекте) | **Недоступен** — ошибка компиляции (нет heap) |
| `Weak<T>` | Доступен | **Недоступен** |
| `tsc_arc_retain` | `ptr->_refcount++` | — |
| `tsc_arc_release` | `--ptr->_refcount; if (ptr->_refcount <= 0 && ptr->_weakcount <= 0) free(ptr)` | — |
| `tsc_weak_upgrade` | `ptr->_refcount > 0 ? (ptr->_refcount++, ptr) : NULL` | — |
| Null-check Weak | `w != NULL && w->_refcount > 0` | — |
| Создание | `Node *n = tsc_arc_alloc(sizeof(Node));` | — |

`Arc<T>` и `Weak<T>` — **desktop-only**. На embedded нет heap → нет ARC → нет shared ownership. Для совместного доступа на embedded используются `Ref<T>` (borrow) и `@static let` (глобальное состояние).

### Ограничения

- `Arc<T>` **только на desktop** — не доступен на embedded (нет heap)
- `Arc<T>` **только для классов** — нельзя `Arc<string>` (строки используют свой ARC), нельзя `Arc<primitive>` (ошибка компиляции)
- `Weak<T>` **нельзя навесить на `@pool`-класс**, `Arc<T>` — тоже (#413): значение уже pointer-формы (BSS-слот не refcounted), вторая звезда строит тип, который не понимает ни один макрос — ошибка компиляции E106. Для `@heap`-класса, **нигде не упомянутого** в `Arc<...>`, — тоже E106: owning-звезда `Node *` плюс Arc-звезда строит `Node * *` (`Array_Node____`); «схлопнуть» звезду для owning-формы нельзя — Arc-ность неотличима от move-семантики. Но если имя `@heap`-класса встретилось в сильном `Arc<...>`, класс arc-marked и `Arc<@heap T>` легален — это один и тот же тип-хендл (#416, раздел выше). Общий случай остаётся **plain-класс + `Arc<T>`**: ручка `Node *`, `tsc_arc_alloc`, `Array_Node__` с arc-ветками free (#405)
- Allocator `none` / `static` — `Arc<T>` недоступен
- Дефолты полей применяются сразу после `tsc_arc_alloc`: `tsc_arc_alloc` использует `calloc` (поля без инициализатора уже нулевые), поля с инициализатором получают значения явными присваиваниями (`n->v = 7;`)

### Почему так

ARC для графов, циклических структур, неопределённого времени жизни. Refcount = предсказуемое освобождение (в отличие от GC). Weak разрывает циклы без утечек — единственный механизм в ARC. Desktop-only: refcount требует atomic operations и heap allocation. Weak dereference всегда null-safe: компилятор требует `?.` или `??` или null-check перед доступом.
