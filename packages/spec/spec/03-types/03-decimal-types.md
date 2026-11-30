## Decimal fixed-point types

> Spec status: unverified · #205

TSClang поддерживает десятичные типы с фиксированной точкой — для финансов, измерений и embedded-систем без FPU. Эти типы не требуют hardware FPU и обеспечивают точное представление десятичных дробей (без ошибок binary floating-point).

### Типы

| Тип | C-тип | Scale | Decimals | Диапазон | Точность |
|------|-------|-------|----------|----------|----------|
| `d8`  | `int8_t`  | 100     | 2 dp | ±1.27           | 0.01 |
| `d16` | `int16_t` | 100     | 2 dp | ±327.67         | 0.01 |
| `d32` | `int32_t` | 10000   | 4 dp | ±214748.3647    | 0.0001 |
| `d64` | `int64_t` | 100000000 | 8 dp | ±92233720368.5 | 0.00000001 |

- **Scale** — множитель: внутреннее значение = real × scale. `1.5` в `d32` = `15000`.
- **Decimals** — количество знаков после запятой.
- `d8` и `d16` делят scale=100 (2 dp) — widening `d8→d16` без потери точности (просто integer widening).
- `d64` использует `int64_t` с 8 знаками после запятой — достаточно для финансовых расчётов.

### C-output

```typescript
let price: d32 = 1.5;
let tax: d16 = 0.85;
let small: d8 = 0.5;
let big: d64 = 1.5;
```

```c
d32_t price = 15000;       // 1.5 × 10000
d16_t tax = 85;            // 0.85 × 100
d8_t small = 50;           // 0.5 × 100
d64_t big = 150000000LL;   // 1.5 × 1e8
```

Отрицательные литералы:

```typescript
let x: d32 = -0.5;
```

```c
d32_t x = -5000;           // -0.5 × 10000
```

### `defaultNumber` и decimal

Если `defaultNumber` установлен в decimal-тип (`d8`/`d16`/`d32`/`d64`), то `number` разрешается в соответствующий decimal-тип:

```typescript
// defaultNumber: "d32"
let x: number = 1.5;       // → d32_t x = 15000
let y: number = 3;         // → d32_t y = 30000
```

### FPU и decimal types

Decimal-типы **не требуют FPU** — это чистая целочисленная арифметика. На платформах с `fpu: false` (AVR, NES и др.):

- `let x: d32 = 1.5` — **OK** (float-литерал конвертируется в scaled integer на этапе компиляции)
- `let x: f64 = 1.5` — **error** (float types not supported, fpu: false)
- `const x = 3.14` — **error** (untyped float literal, defaultNumber не decimal)

### Литерал-конверсия

При присвоении float-литерала к decimal-типу:
1. Парсится десятичное значение
2. Умножается на scale соответствующего типа
3. Округляется (round-half-away-from-zero)
4. Сохраняется как integer

Конверсия точная — строка → BigInt, без double-промежуточности: граница `d64` (`92233720368.54775807`, raw `INT64_MAX`) представима ровно, тогда как double-арифметика округлила бы её до 2⁶³ и отвергла как overflow.

```typescript
let a: d32 = 1.5;       // 15000
let b: d32 = 3;         // 30000 (integer literal → scaled)
let c: d16 = 0.85;      // 85
let d: d8 = 0.5;        // 50
let e: d64 = 1.5;       // 150000000LL
```

### C typedefs

В `runtime.h` определены:

```c
typedef int8_t   d8_t;
typedef int16_t  d16_t;
typedef int32_t  d32_t;
typedef int64_t  d64_t;
```

Отдельные typedef-имена (не `int32_t` напрямую) позволяют компилятору различать decimal и integer типы по C-имени.

### Арифметика

Для операндов одного decimal-типа:

| Операция | Поведение | C-output |
|----------|-----------|----------|
| `+`, `-` | Прямое сложение/вычитание scaled integers (точное) | `a + b`, `a - b` |
| `*` | Умножение с нормализацией: `(a * b) / scale`, round-half-away-from-zero | `tsc_mul_dXX(a, b)` |
| `/` | Деление с масштабированием: `(a * scale) / b`, round-half-away-from-zero + div-by-zero guard | `tsc_div_dXX(a, b)` |
| `%` | Остаток от деления scaled integers (точное) + div-by-zero guard | `a % b` |

Runtime helpers в `runtime.h` (`static inline`):
- `tsc_mul_d8/d16/d32/d64` — умножение с wider intermediate (int16→int32→int64→`__int128`)
- `tsc_div_d8/d16/d32/d64` — деление с wider intermediate

```typescript
let a: d32 = 1.5;      // 15000
let b: d32 = 0.5;      // 5000
let sum = a + b;        // 20000 (2.0)
let prod = a * b;       // tsc_mul_d32(15000, 5000) = 7500 (0.75)
let quot = a / b;       // tsc_div_d32(15000, 5000) = 30000 (3.0)
```

**Смешанные decimal-типы запрещены:** `d16 + d32` — compile error. Используйте явный `as` cast.

**Смешанные decimal + integer запрещены:** `d32 + i32`, `d32 + 1` (где `1: i32`) — compile error. Integer-типы всегда шире decimal в диапазоне, но decimal имеет дробную часть — нет безопасного направления для auto-widening. Используйте явный cast: `d32 + (1 as d32)` или `(d as i32) + i`.

**Numeric literals — исключение:** `d32 += 1.5` — разрешено. Numeric literal масштабируется под `_expectedType` (decimal), поэтому widening check пропускается.

**Compound assignment:** `+=`, `-=` работают напрямую. `*=`, `/=` используют runtime helpers: `a = tsc_mul_d32(a, b)`.

### Overflow

Переполнение decimal наследует **контракт signed integer** — defined two's-complement wrap на scaled integer, никаких UB.

| Операция | Поведение при переполнении |
|----------|----------------------------|
| `+`, `-` (binary и compound) | **Defined wrap** через unsigned cast — тот же паттерн, что у `i8..i64`: `(d32_t)((uint32_t)a + (uint32_t)b)` |
| `*`, `/` | Runtime helper с wider-промежутком; результат вне диапазона типа сужается two's-complement wrap'ом (implementation-defined в C, wrap на gcc/clang) |
| `%` | Точный остаток scaled integers; деление на ноль — runtime abort |

```typescript
const a: d8 = 1.27;
const b: d8 = a + (0.01 as d8);   // raw: 127 + 1 -> int8 wrap -> -128
console.log(b);                    // -1.28
const c: d8 = 1.2;
const d: d8 = c * (1.2 as d8);    // raw: 120*120 = 14400 -> /100 = 144 -> wrap
console.log(d);                    // -1.12
```

```c
const d8_t b = (d8_t)((uint8_t)a + (uint8_t)(d8_t)(0.01 * 100.0));
const d8_t d = tsc_mul_d8(c, (d8_t)(1.2 * 100.0));
```

**`safe-math` не применяется к decimal-арифметике** (как и к float): переполнение — defined wrap, panic не нужен. Явный контроль границ — `Math.saturatingCast<T>` / `Math.checkedCast<T>`.

### Casts (`as`)

Decimal casts требуют масштабирования (scale conversion), не plain C cast.

| Направление | Формула | Поведение |
|-------------|---------|-----------|
| `dXX as iYY` | `expr / scale` | Truncate toward zero |
| `iYY as dXX` | `expr * scale` | Scale up (точное) |
| `dXX as dYY` (widen) | `expr * (dstScale / srcScale)` | Точное (ratio — integer) |
| `dXX as dYY` (narrow) | `expr / (srcScale / dstScale)` | Truncate toward zero |
| `dXX as f64` | `expr / scale.0` | Точное |
| `f64 as dXX` | `expr * scale.0` | Truncate toward zero |

```typescript
let d: d32 = 1.5;
let i = d as i32;       // (int32_t)(d / 10000) = 1 (truncate)
let back = i as d32;    // (d32_t)(i * 10000) = 10000 (1.0)
let w: d16 = 0.5;
let widened = w as d32;  // (d32_t)(w * 100) = 5000 (0.5, scale 100→10000)
let narrowed = d as d16; // (d16_t)(d / 100) = 150 (1.5, scale 10000→100)
let f = d as f64;       // (double)(d / 10000.0) = 1.5
```

**`no-lossy-cast` strict rule:** decimal narrowing (`d32 as d16`) и decimal→integer (`d32 as i32`) считаются lossy и требуют отключения правила.

**`_isSafeWidening` для decimal:** widening (`d8→d16→d32→d64`) — safe. Все остальные decimal→non-decimal и narrowing — unsafe (требуют явный `as`).

### Math functions

Decimal аргументы сохраняют тип в возвращаемом значении: `Math.abs(d32_val)` → `d32`, `Math.sqrt(d32_val)` → `d32`.

| Функция | Поведение для decimal | C-output |
|---------|----------------------|----------|
| `Math.abs(x)` | Integer abs (`abs`/`llabs`) | `(d32_t)abs(x)`, `(d64_t)llabs(x)` |
| `Math.sign(x)` | Знак × scale | `(d32_t)(((x > 0) - (x < 0)) * 10000)` |
| `Math.min/max(a, b)` | Прямое сравнение (integer compare = real compare) | тернарник |
| `Math.floor/ceil/round/trunc(x)` | Convert-compute-convert через `double` | `(d32_t)floor((double)(x) / S.0) * S.0` |
| `Math.sqrt/cbrt(x)` | Convert-compute-convert | `(d32_t)sqrt((double)(x) / S.0) * S.0` |
| `Math.sin/cos/tan/...` | Convert-compute-convert | аналогично |
| `Math.pow/hypot/atan2(a, b)` | Оба аргумента конвертируются в double, результат — обратно | `(d32_t)pow((double)(a) / S.0, (double)(b) / S.0) * S.0` |

**Важно:** transcendentals используют `double` внутри (требуется FPU). На `fpu: false` платформах эти функции недоступны для decimal. Чистые integer операции (`abs`, `sign`, `min/max`) работают везде.

### Math.roundCast\<T\>(x)

`as` cast — truncate toward zero. `Math.roundCast<T>(x)` — round-half-away-from-zero, затем cast.

| Направление | Формула |
|-------------|---------|
| `roundCast<i32>(d32_val)` | `(int32_t)((val >= 0) ? ((val + scale/2) / scale) : ((val - scale/2) / scale))` |
| `roundCast<d16>(d32_val)` | `(d16_t)((val >= 0) ? ((val + ratio/2) / ratio) : ((val - ratio/2) / ratio))` |
| `roundCast<i32>(f64_val)` | `(int32_t)round(val)` |
| Widening / same-type | Эквивалентно `as` (без потери точности) |

```typescript
let d: d32 = 3.5;
let i = Math.roundCast<i32>(d);   // 4 (round-half-away-from-zero)
let t = d as i32;                  // 3 (truncate)
```

### Math.saturatingCast\<T\>(x) и Math.checkedCast\<T\>(x)

Поддерживают decimal target-типы (`d8`/`d16`/`d32`/`d64`). При scale conversion clamp применяется к raw integer range target-типа.

```typescript
let big: d64 = 999999.99999999;
let clamped = Math.saturatingCast<d32>(big);  // INT32_MAX as d32_t
```

### Форматирование

Decimal значения форматируются с фиксированным числом знаков после запятой:

| Тип | Формат | Пример |
|------|--------|--------|
| `d8` | `N.NN` | `0.50` |
| `d16` | `N.NN` | `1.50` |
| `d32` | `N.NNNN` | `1.5000` |
| `d64` | `N.NNNNNNNN` | `1.50000000` |

Runtime: `tsc_dec_dtoa(int64_t v, int32_t scale, int decimals)` — вращающиеся static buffers (для `console.log`, template literals). `tsc_dXX_to_string()` — heap-allocated `String` (для `.toString()`, string concat).

```typescript
let a: d32 = 1.5;
console.log(a);          // "1.5000"
let s = a.toString();    // "1.5000"
let t = `val=${a}`;      // "val=1.5000"
```

### parse / tryParse

Все decimal типы поддерживают статические методы `parse()` и `tryParse()` для конвертации строк:

```typescript
let x = d32.parse("3.14");         // d32 = 3.1400, panics on invalid input
let opt = d32.tryParse("abc");     // opt_d32 = null
let opt2 = d32.tryParse("2.7");    // opt_d32 = 2.7000
```

- `dXX.parse(s)` — парсит строку в scaled integer, panics при невалидном вводе
- `dXX.tryParse(s)` — возвращает `opt_dXX`, `null` при невалидном вводе

Парсинг — pure integer, не требует FPU. Поддерживаются опциональный знак, целая часть, десятичная точка и дробная часть. Округление — round-half-away-from-zero (как в арифметике). Лишние знаки после запятой (сверх precision типа) округляются.

Runtime: `tsc_dXX_parse(String)` / `tsc_dXX_try_parse(String)`.
