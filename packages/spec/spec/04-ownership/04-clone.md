## Clone

> Spec status: verified · 2026-12-08 · #384 (A2)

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
- массивы-поля → поэлементный клон (см. ниже)
- throws-классы → клон сообщения об ошибке
- класс из одних примитивов → `return *self;` (тривиально копируем)
- discriminated unions → копия активного тега (спящие варианты не трогаются)

Циклические графы (A ↔ B через nullable-поля) корректны: forward-декларация + флаг «уже выводится».

Рукописный `clone()` — обычный метод с borrow-`self` (не move-метод): источник жив после вызова.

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

### NOT YET

- `Arc<T>` — deep copy через `structuredClone` не реализован; текущий вывод — поверхностное копирование хэндла
- `@heap`-объекты и массивы `@heap`-указателей — deep clone не поддержан: `E025` + help «deep clone of @heap element arrays is not supported yet»
