## Clone

> Spec status: verified · 2026-12-08 · #384 (A2), #387 (@heap, Arc)

`Clone` — интерфейс-маркер для deep copy. Два синтаксиса, одна семантика:

```typescript
interface Clone {
    clone(): this;
}

class User implements Clone {   // implements — компилятор выводит clone() сам
    name: string;
    age: i32;
}

let u1 = new User("Alice", 30);
let u2 = structuredClone(u1);  // функциональный стиль
let u3 = u1.clone();           // метод — то же самое
console.log(u1.name);          // ok — u1 жив и владеет своими данными
```

### Гейт: `implements Clone` или рукописный `clone()`

Клонирование owned-класса доступно только если класс:

1. объявлен `implements Clone` — компилятор **автоматически выводит** `X_clone` (deep copy по полям), или
2. имеет рукописный метод `clone()` — вызывается он (пользовательская реализация выигрывает, `X_clone` не выводится — конфликта имён нет).

Иначе — ошибка компиляции:

```typescript
class Inner { tag: string; }
let a = new Inner("bolt");
let b = a.clone();
// error[E025]: Inner does not implement Clone
// help: add "implements Clone" to the class — the compiler derives a deep clone() automatically
// help: a hand-written clone() method counts as implementing Clone
```

Гейт действует на все три входа: `.clone()`, `structuredClone(x)`, элементы массива.

### Выведенный `X_clone`

`static X X_clone(const X *self)` — **заимствует** источник (источник остаётся живым и владеющим), возвращает независимую глубокую копию:

- `string`-поля → `tsc_string_retain` (счётчик ссылок +1)
- вложенные owned-классы → `Y_clone(&self->f)` рекурсивно; **клонируемость вирусна** — поле-класс без `implements Clone`/рукописного `clone()` даёт `E025` с именем этого поля-класса
- nullable-поля `Y|null` → heap-аллокация + `Y_clone`
- поля @heap-классов (`p: Point` / `p: Point | null`, `Point *`) → `Point_clone(self->p)` — свежий блок на поле, каскад по цепочке
- массивы-поля → поэлементный клон (см. ниже)
- throws-классы → клон сообщения об ошибке
- класс из одних примитивов → `return *self;` (тривиально копируем)
- discriminated unions → копия активного тега (спящие варианты не трогаются)

Циклические графы (A ↔ B через nullable-поля) корректны: forward-декларация + флаг «уже выводится».

Рукописный `clone()` — обычный метод с borrow-`self` (не move-метод): источник жив после вызова.

### `@heap`-классы (#387)

Для @heap-класса выводится **указательная форма** — `static X *X_clone(const X *self)`: `tsc_malloc` нового блока, `*_r = *self`, затем те же категории полей (строки — retain, @heap-поля — каскад `Y_clone(self->f)` на новый блок, nullable — malloc + копия pointee, массивы — поэлементно). Результат — полноценный отдельный объект: мутация клона не затрагивает источник.

```typescript
@heap class Point implements Clone { x: i32; constructor(x: i32) { this.x = x; } }
let a = new Point(1);
let b = a.clone();       // Point *b = Point_clone(a); — новый tsc_malloc-блок
let c = structuredClone(a);  // то же самое
b.x = 99;                // a.x по-прежнему 1
```

Вызов идёт по указателю без `&` (`Point_clone(a)`), тип результата — тот же `X *`. Гейт `implements Clone` действует как для value-классов (`E025` без него). Discriminated-union @heap-классы derived-клон не поддерживают (`E025` + help).

### `Arc<T>` (#387)

Deep copy для Arc-переменной — **новый независимый Arc**, а не рост refcount: `tsc_arc_alloc` свежего блока + копия payload + сброс заголовка (`refcount = 1`, `weakcount = 0`). До фикса `structuredClone(a)` молча копировал хэндл (`(Node *)(a)` — мутация клона меняла источник), `.clone()` выдавал невалидный C.

```typescript
class Counter implements Clone { v: i32; }
let a: Arc<Counter> = new Counter();
a.v = 7;
let b = structuredClone(a);   // Counter *b = Counter_clone(a); — новый блок, refcount = 1
b.v = 42;
console.log(a.v);             // 7 — источник не тронут
```

Выводится указательная форма `static Counter *Counter_clone(const Counter *self)` с теми же категориями полей, что у @heap-формы: строки — retain, вложенные value-классы — `Y_clone`, nullable — malloc + клон pointee, @heap-поля — каскад, массивы — поэлементно.

Особенности ARC-семантики:

- `*_r = *self` затягивает refcount/weakcount источника — заголовок сбрасывается явно (`1`/`0`), клон — полноценный отдельный Arc
- **поля `Arc<Y>` / `Weak<Y>` внутри класса копируются поверхностно** (шареный указатель) — так же, как в value-форме: weak-ссылки клонированного объекта продолжают указывать на исходные блоки; каскадного клонирования графа через Arc-поля нет
- гейт `implements Clone` / рукописный `clone()` действует как обычно (`E025`); discriminated-union Arc-классы derived-клон не поддерживают (`E025` + help)

**Массивы @heap-указателей** (`X[]`, элементы `X *`, массив владеет аллокациями — #361): `tsc_array_clone_X` клонирует каждый элемент через `X_clone` — свежая аллокация на элемент, клон-массив владеет своими pointee:

```typescript
let arr: Point[] = [new Point(1), new Point(2)];
let c = arr.clone();
c[0].x = 99;             // arr[0].x по-прежнему 1
```

### Строки и примитивы

- `string` — auto-implement Clone: `s.clone()` / `structuredClone(s)` → `tsc_string_clone` (retain + возврат хэндла; у получателя своя доля владения)
- примитивы и shape-структуры — C-копия по значению (`structuredClone(p)` для `Pair { a: i32; b: i32; }` — сырая копия, безвредна для trivially-copyable)

### Массивы

`arr.clone()` / `structuredClone(arr)` клонируют поэлементно, если элементы реализуют `Clone`:

```typescript
let arr = [1, 2, 3];
let arr2 = arr.clone();           // ok — примитивы

let users = [user1, user2];
let users2 = users.clone();       // ok — User implements Clone

let items = [item1, item2];
let items2 = items.clone();       // error[E025]: Item does not implement Clone
```

Элементы-строки/runtime-примитивы → runtime slice (строки — retain на элемент); элементы-классы → `tsc_array_clone_<T>` с `X_clone` на элемент; вложенные `Array_T` — рекурсивно.

### `clone()` как обход E007/E009

`clone()` заимствует источник — ничего не двигается. Поэтому клон легален там, где move запрещён (#384 A1):

```typescript
take(this.inner.clone());   // ok — вместо E007 (cannot move out of field)
take(arr[0].clone());       // ok — вместо E009 (cannot move out of array by index)
```

`let b = this.inner.clone(); take(b);` — то же самое: копия живёт в собственном слоте.

Массив-поля и элементы-массивы (#384 A3) — тот же обход:

```typescript
take(this.arr.clone());     // ok — вместо E007 для массив-поля: tsc_array_clone_<T>
return xs[0].clone();       // ok — вместо E009 для элемента-массива (xs: Inner[][])
```

Гейт действует как обычно: элементы массива должны реализовать `Clone` (`Inner implements Clone`), иначе `E025`. После клона источник жив: `this.arr.length` читается дальше.

### Spread

Spread = всегда copy для всех типов (см. [08-spread-destructuring.md](../08-collections/08-spread-destructuring.md) — spread/destructuring/merge всегда copy) — независимо от `Clone`.
