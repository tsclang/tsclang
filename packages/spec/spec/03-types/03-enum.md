## Enum

> Spec status: unverified · #205

### Числовой enum

```typescript
enum Direction { North, South, East, West }   // 0, 1, 2, 3
enum Color { Red = 1, Green = 2, Blue = 4 }   // явные значения (битовые флаги)
```

C-output:
```c
typedef enum { Direction_North = 0, Direction_South = 1, Direction_East = 2, Direction_West = 3 } Direction;
static const Direction Direction_values[] = { Direction_North, Direction_South, Direction_East, Direction_West };
static const char*    Direction_names[]  = { "North", "South", "East", "West" };
```

### Строковый enum

```typescript
enum Status { Ok = "OK", Fail = "FAIL", Pending = "PENDING" }
```

C-output:
```c
typedef enum { Status_Ok, Status_Fail, Status_Pending } Status;
static const char* Status_strings[] = { "OK", "FAIL", "PENDING" };
```

**Значение члена — строка** (#314; TS parity). Член string-enum в строковых контекстах ведёт себя как его строковое значение, а не как int-константа:

```typescript
enum Status { Ok = "OK", Fail = "FAIL" }

const s: string = Status.Ok;   // "OK" — rodata-представление, без копии
let t = "s:" + Status.Ok;     // "s:OK" — конкатенация (op '+' с string-enum → String)
t = Status.Fail;              // присваивание в string-цель — "FAIL"
```

Числовое ядро (`-`, `*`, ...) с string-enum — ошибка смешения; числовой enum (`NE.X + 1`) остаётся арифметикой, как раньше. `const enum` в этих формах — та же ошибка `E416` (нет runtime-таблицы).

### const enum

Только C enum, без runtime таблиц. Используется когда важен размер бинаря (embedded).

```typescript
const enum Pin { PA0 = 0, PA1 = 1, PB0 = 8, PB1 = 9 }
```

C-output:
```c
typedef enum { Pin_PA0 = 0, Pin_PA1 = 1, Pin_PB0 = 8, Pin_PB1 = 9 } Pin;
// больше ничего — нет таблиц
```

Утилиты на `const enum` недоступны — ошибка компилятора:
```typescript
Pin.values()         // error: const enum has no runtime table
Pin.fromValue(0)       // error: const enum has no runtime table
Pin.PA0.toString()   // error: const enum has no runtime table
```

### Утилиты enum (только обычный enum)

```typescript
enum Direction { North, South, East, West }

Direction.values()           // Direction[] — все значения: [North, South, East, West]
Direction.fromValue(2)         // Direction | null — Direction.East | null если не найдено
Direction.North.toString()   // string — "North"

// использование
for (const d of Direction.values()) {
    console.log(d.toString());
}

const d = Direction.fromValue(userInput);
if (d != null) {
    console.log(d.toString());
}
```

**Приёмник `.toString()` — любое значение enum-типа (#460):** переменная, результат вызова, цепочка вызовов — всё эквивалентно форме `Direction.North.toString()`:

```typescript
function getDir(): Direction { return Direction.South; }
let d: Direction = Direction.West;

d.toString()          // "West"
getDir().toString()   // "South" — результат вызова
obj.getDir().toString() // цепочка: приёмник — результат внутреннего вызова
```

Результат — строка-имя члена (для string-enum — его строковое значение); в C это `const char *` из статических таблиц, владение не передаётся.

Enum-значения и в остальных строковых контекстах дают имя, как в TypeScript (#460):

```typescript
`${d}`           // "West" — интерполяция template literal
"d=" + d         // "d=West" — конкатенация со строкой
String(d)        // "West" — глобальный конструктор
```

На `const enum` все эти формы дают ту же ошибку компилятора, что и `Pin.PA0.toString()` (см. выше).

### Печать enum в console (#461)

`console.log` печатает enum-значение так же, как JS/Node:

```typescript
enum Direction { North, South, East, West }
enum Status { Ok = "OK", Fail = "FAIL" }

let d: Direction = Direction.West;
let s: Status = Status.Ok;
console.log(d);   // 3  — числовой enum печатается числом (C-значение = TS-число)
console.log(s);   // OK — строковый enum печатает строковое значение члена
```

Nullable-enum (`T | null`, `x?: T`) печатает `null` при отсутствии значения — не внутренний сентинел:

```typescript
const miss = Direction.fromValue(99);
console.log(miss);   // null
```

На `const enum` печать строкового значения — та же ошибка `E416` (нет runtime-таблицы); числовой `const enum` печатается числом без таблиц.

### enum в switch / match

```typescript
// switch — компилятор выдаёт warning если не все значения покрыты
switch (dir) {
    case Direction.North: ...; break;
    case Direction.South: ...; break;
    case Direction.East:  ...; break;
    case Direction.West:  ...; break;
}

// match — ошибка компилятора если не все значения покрыты (exhaustiveness)
const label = match (dir) {
    Direction.North => "вверх",
    Direction.South => "вниз",
    Direction.East  => "вправо",
    Direction.West  => "влево",
    // _ не нужен — все случаи покрыты
};
```

### enum vs const enum

| | `enum` | `const enum` |
|---|---|---|
| C-output | `typedef enum` + таблицы | только `typedef enum` |
| `.values()` | ✅ | ❌ |
| `.fromValue()` | ✅ | ❌ |
| `.toString()` | ✅ | ❌ |
| Размер бинаря | больше | минимальный |
| Применение | общий случай | embedded, флаги, константы |

### Инициализация переменных enum

Enum — единственный тип в TSClang, требующий явной инициализации. В отличие от TypeScript (где неинициализированная enum-переменная = `undefined`), TSClang требует явного значения или nullable-аннотации.

```typescript
let c: Color;              // compile error: variable of enum type must be initialized
let c: Color = Color.Red;  // OK
let c?: Color;             // OK — sugar for Color | null, default null
let c: Color | null;       // OK — opt_Color, default null
```

Обоснование:
- Авто-init первым членом был бы неожиданным для TS-разработчика (в TS = `undefined`).
- Explicit-value enum с дырками (`enum E { A=5, B=10 }`) делает `= 0` невалидным значением.
- Честнее требовать явное присвоение или `?`, чем молча подставлять значение.
- Nullable enum (`Color | null`) компилируется в `opt_Color` с `has_value` флагом.
