## Числовые типы

> Spec status: unverified · #205

- Полный набор: `i8`, `i16`, `i32`, `i64`, `u8`, `u16`, `u32`, `u64`, `isize`, `usize`, `f32`, `f64`, `d8`, `d16`, `d32`, `d64`
- Decimal fixed-point типы (`d8`/`d16`/`d32`/`d64`) — integer storage с scale factor, exact decimal arithmetic без FPU. Подробно: [03-decimal-types.md](./03-decimal-types.md).
- **`char`** — тип для символьных данных (элемент строки, символьный литерал). Семантически отличается от `u8`: `char` = «символ», `u8` = «число / байт». В C-output: `char` → `char`, `u8` → `uint8_t`. Оба — 8 бит, взаимозаменяемы в присваивании. `for (const ch of str)` автовыводит `ch: char`. Символьные литералы (`'A'`, `'\n'`) с аннотацией `: char` или `: u8` → числовое значение. Строковые литералы (`"A"`) с аннотацией `: char` или `: u8` → числовое значение (только single ASCII char). Без аннотации — `'A'` и `"A"` → `string` (П2, TS compat). Многобайтовые, пустые и многосимвольные строки с `: char` / `: u8` — ошибка компиляции.

### Числовые литералы

TSClang поддерживает пять форматов записи целочисленных литералов:

| Формат | Префикс | Пример | C-вывод |
|--------|---------|--------|---------|
| Десятичный | — | `255` | `255` |
| Шестнадцатеричный | `0x` | `0xFF` | `0xFF` |
| Двоичный | `0b` | `0b1010` | `10` |
| Восьмеричный | `0o` | `0o77` | `077` |
| BigInt-суффикс | `n` | `42n` | `42LL` |

> Legacy octal (`0123`) — ошибка компилятора. Используйте префикс `0o`: `0o123`.

**BigInt-литералы (`42n`)** — точная запись 64-битных целых без потерь JS-double (как в TS). Правила:

- Только целая форма: `42n`, `0xFFn`, `0b1010n`, `0o17n` — допустимы; `1.5n`, `1e5n` — ошибка лексера.
- Суффикс `n` осмыслен только для `i64` / `u64`: `let x: i32 = 42n` → error[E124]; диапазон проверяется error[E101] (`9223372036854775808n` не влезает в `i64`).
- Без аннотации тип автовыводится как в TS: `let a = 42n` → `i64`, `let b = 9223372036854775808n` → `u64`.
- **Смешивание с обычными литералами**: выражение, содержащее n-литерал, — 64-битное целое; float-default его не понижает: `let a = 42n + 1` → `i64` даже при `defaultNumber = f64` (C: `int64_t a = 42LL + 1LL;`). Точность сохраняется: `9007199254770993n + 1` → `9007199254770994` (через JS-double было бы `9007199254770992`).
- **Аннотация `number`** резолвится через `defaultNumber` до проверки n-литерала: при `defaultNumber = i64` → `let a: number = 42n` валидно (`int64_t a = 42LL`), `let a: number = 42n + 1` тоже; при `defaultNumber = f64` → чистый `42n` даёт error[E124], а `42n + 1` — error[E100] (неявный i64 → f64 теряет точность, нужно `as f64`).
- В C-выводе n-литерал **всегда** несёт суффикс по своему диапазону — в любой позиции выражения, не только в инициализации: `42n` → `42LL`, `18446744073709551615n` → `18446744073709551615ULL`. Голая константа вне диапазона `long long` — constraint violation в C.
- Границы `i64`/`u64` представимы точно: `9223372036854775807n`, `-9223372036854775808n`, `18446744073709551615n`.
- Не поддерживаются: bigint-literal типы (`let x: 42n`), в enum-членах и match-паттернах (как в TS для enum) — явная ошибка парсера.

```typescript
const a: i32 = 0xFF        // hex → 255
const b: i32 = 0b1010      // binary → 10
const c: i32 = 0o77        // octal → 63
const d: i32 = 255         // decimal
```

Для удобочитаемости допускаются разделители `_`:

```typescript
const mask: u32 = 0xFF_FF_FF_FF
const flags: u16 = 0b1010_0101
const big: i64 = 1_000_000
```

**Все три механизма автокаста числовых типов применяются к нестандартным форматам записи так же, как к десятичным:**

```typescript
// Механизм 1 — type-level widening
const a: u8 = 0xFF
const b: i16 = a           // ✅ u8 → i16 (safe widening)

// Механизм 2 — compile-time анализ значений
const x: i32 = 0xFF
const y: u32 = 0b1010
const z: f64 = x + y       // ✅ — оба const, значения известны

// Механизм 3 — явный as
let flags: u16 = 0b1010_0101
let mask: i32 = flags as i32  // ✅
```

### usize — платформенный тип размера

`usize` — беззнаковое целое, размер которого совпадает с разрядностью платформы. Транслируется в `size_t` в C.

| Платформа | Размер `usize` | C-тип |
|-----------|---------------|-------|
| 64-bit (desktop/server) | 64 бита | `uint64_t` / `size_t` |
| 32-bit (embedded Cortex-M, ESP) | 32 бита | `uint32_t` / `size_t` |
| 16-bit (AVR ATmega) | 16 бит | `uint16_t` / `size_t` |

Литералы `usize` проверяются на диапазон как у прочих целых типов: `let x: usize = -1` → error[E101] (беззнаковый, минимум 0). Верхняя граница следует профилю платформы: на 64-bit — `0..18446744073709551615`, на 32-bit — `0..4294967295`.

Используется для:
- размеров буферов и массивов (`buf.length`, `arr.length`)
- смещений и индексов при работе с памятью
- возвращаемых значений системных вызовов (количество байт)

```typescript
const buf = new Buffer(1024)
const len: number = buf.length    // number, не конкретный тип
```

Автокаст `usize` → `i64` без потерь на всех платформах. `usize` → `i32` — требует явный `as` (может усечь на 64-bit).

```typescript
const n: usize = buf.length
const n32 = n as i32    // явно — может потерять данные если > 2GB
const n64: i64 = n      // неявно — без потерь
```

**`usize` не используется для:**
- обычной бизнес-логики (суммы, идентификаторы, счётчики) — там `i32`/`i64`
- отрицательных значений — для смещений которые могут быть отрицательными используйте `isize` или `i64`

### isize — платформенный знаковый тип

`isize` — знаковый аналог `usize` (C `ptrdiff_t`), ширина совпадает с разрядностью платформы: на 64-bit диапазон `-9223372036854775808..9223372036854775807`. Литералы вне диапазона → error[E101] (как у `usize` и прочих целых). `console.log(isize)` печатает через 64-битный путь — значения вне int32 не обрезаются (`4294967295` печатается как есть, не `-1`).

- TypedArray алиасы — синонимы нативных типизированных массивов для JS-совместимости:
  ````typescript
  type Uint8Array   = u8[]    type Int8Array    = i8[]
  type Uint16Array  = u16[]   type Int16Array   = i16[]
  type Uint32Array  = u32[]   type Int32Array   = i32[]
  type Float32Array = f32[]   type Float64Array = f64[]
  ```
  Никакого runtime overhead — только алиасы. `Uint8Array` и `u8[]` взаимозаменяемы.

- Синоним: `number` = `defaultNumber` из профиля платформы (совместимость с TypeScript-стилем)
  - `defaultNumber` — обязательное поле профиля (см. `13-platform-capabilities.md`)
  - Переопределяется в проекте через `"defaultNumber"` в `builds.*` (override над профилем)
  ````typescript
  // Десктоп (defaultNumber = f64)
  const a = 1;           // number (f64, double) — целочисленный литерал без аннотации
  const b: number = 1;   // f64 (number = f64) — то же самое, явно
  const c: f32 = 1;      // f32 (явно)

  // AVR/NES (defaultNumber = i16, no FPU)
  const a = 1;           // number (i16, int16_t) — целочисленный литерал
  const b: number = 1;   // i16 (number = i16)
  const c: i32 = 1;      // i32 (явно)
  const d = 1.0;         // error: float literal not supported (fpu: false)
  ```

  `number` принимает только числовые литералы: `let x: number = true` / `= "hello"` → error[E124] (как в TS — TS2322). Исключение — `= 42n` при `defaultNumber = i64`: n-литерал проверяется после резолва `number` (см. [BigInt-литералы](#числовые-литералы)).

- **Performance warnings на 8-bit таргетах (AVR, NES) — W011**

  На `"target": "avr"` компилятор выдаёт предупреждения для типов, которые дороги на 8-bit ALU:

  | Тип | Причина | Hint |
  |-----|---------|------|
  | `f64` | 8 байт, softfloat ~100 инструкций на операцию | `use f32 or integer type` |
  | `f32` | 4 байт, softfloat ~50 инструкций | нет (это рекомендованный тип) |
  | `i64` / `u64` | 8 байт, 8-bit ALU требует цепочку из 8 инструкций | `use i32/u32 if range allows` |

  ````typescript
  // AVR — примеры warnings
  const x: i64 = 1000000   // warning: i64 on 8-bit target is expensive
                            // hint: use i32 or u32 if range allows (max i32: 2147483647)
  const y: f64 = 3.14      // warning: f64 on 8-bit target is inefficient
                            // hint: use f32 (max f32: ~3.4e38, precision: 7 digits)
  const z: i32 = 1000000   // ✅ no warning
  const w: f32 = 3.14      // ✅ no warning
  ```

  Предупреждения не блокируют сборку — код валиден, просто неэффективен. Подавить через `"performanceWarnings": false` в `tsc.package.json`.

  `i16`/`u16` и меньше — нет warning (нативные для AVR). `i32`/`u32` — нет warning (обычны, avr-gcc оптимизирует).
- Type inference выводит конкретный тип для всех значений:
  - целые числа (и hex-литералы) → `number` (= defaultNumber, переопределяется через `defaultNumber`)
  - числа с точкой/экспонентой → `f64` при integer-`defaultNumber` (#314; П2 — TS parity: `const a = 1.5` — вещественное значение независимо от целочисленного default). При float/decimal-`defaultNumber` (`f32`, `f64`, `d8`..`d64`) — сам `defaultNumber`. На `fpu: false` — та же ошибка, что и для других float-литералов (float literal not supported).
  - строки → `string`, булевые → `boolean`
  - однородный массив → `T[]` (где `T` выводится по элементам)
  - смешанный массив (разные типы элементов) → **compile error** — требуется explicit type annotation (tuple или typed array)
  - явная аннотация переопределяет: `const i: i32 = 1` → `i32`
- Сообщения об ошибках используют конкретный тип: `expected f64, got i32`
- Все числа — примитивы, передаются по значению

### Type inference: правила и примеры

**Ok — неявный вывод (однозначный):**

```typescript
let a = 10;              // → number (defaultNumber → f64 на desktop, f32 на embedded)
let b = 10.0;            // → f64 (float text — П2 TS parity, #314)
let c = "hello";         // → string
let d = 'a';             // → string (одинарные = двойные)
let e = true;            // → boolean
let f = null;            // → null
let g = [1, 2, 3];       // → number[] (однородный — все элементы number)
let h = ["a", "b"];      // → string[] (однородный — все элементы string)
let p = { x: 1, y: 2 }; // → anonymous struct { x: number, y: number }
```

**Error — смешанный массив требует explicit type:**

```typescript
let g = [1, 'a'];        // Error: mixed array literal — specify type: [number, string] (tuple) or T[]
let t = [1, "a", true];  // Error: mixed array literal — specify type: [number, string, boolean] or T[]
let u = [obj, 42];       // Error: mixed array literal — specify type: [MyClass, number] or T[]
```

**Ok с explicit type:**

```typescript
let g: [number, string] = [1, 'a'];           // → tuple (value type, фиксированный layout)
let t: [i32, string, boolean] = [1, "a", true];  // → tuple
let nums: i32[] = [1, 2, 3];                  // → Array_i32 (override defaultNumber)
```

**Обоснование:**
- **П2**: TS выводит `(string | number)[]` для `[1, 'a']` — почти всегда не то что нужно
- **П3**: explicit лучше implicit для нетривиальных типов
- **П1**: tuple = value type с фиксированным layout, компилятор не должен угадывать

### Literal overflow

Числовой литерал без явной аннотации получает тип `number` = `defaultNumber`. Если значение не помещается в диапазон `defaultNumber` → compile error.

```typescript
// defaultNumber = f64 (desktop, по умолчанию)
let a = 100          // ok — double
let b = 100500       // ok — double
let c = 3.14         // ok — double

// defaultNumber = i8 (old platform, конфигурируется)
let a = 100          // ok — i8 (-128..127)
let b = 100500       // error: literal 100500 overflows i8 (-128..127)
                      // hint: use explicit type, e.g. let b: i32 = 100500
let c: i32 = 100500  // ok — явная аннотация, тип i32

// В выражениях — та же проверка:
if (x < 100500) ...             // error при defaultNumber = i8
if (x < (100500 as i32)) ...    // ok — as снимает overflow check (программист явно указал тип)
```

**Правило**: `as T` снимает overflow check — программист берёт ответственность на себя. Без `as` — compile error при выходе за диапазон `defaultNumber`.

### Поведение integer overflow

TSClang определяет поведение integer overflow явно — никаких UB (undefined behavior) как в C.

**Default mode (без strict rules):**

| Операция | Типы | Поведение при overflow |
|----------|------|------------------------|
| `+`, `-`, `*` | signed (`i8`..`i64`) | **Defined wrap** через unsigned cast: `(int32_t)((uint32_t)a + (uint32_t)b)`. Two's complement, предсказуемо на всех платформах |
| `+`, `-`, `*` | unsigned (`u8`..`u64`) | Native C wrap (defined by C standard) |
| `+`, `-`, `*` | decimal (`d8`..`d64`) | **Defined wrap** на scaled integer — тот же unsigned-cast контракт, что у signed ([Decimal Overflow](03-decimal-types.md#overflow)) |
| `/`, `%` | любые integer | **Runtime abort** при делении на ноль или `INT_MIN / -1` (trap на x86) |
| `+`, `-`, `*`, `/`, `%` | `f32`, `f64` | IEEE 754: overflow → `±Infinity` (после поглощения до порога округления), underflow → субнормали → `±0`; не заворачивается — без panic |

```c
// Generated C for signed i32: a + b
(int32_t)((uint32_t)a + (uint32_t)b)   // defined wrap, no UB

// Generated C for i32: a / b
int32_t _tsc_div_N = b;
if (_tsc_div_N == 0) { fprintf(stderr, "panic: division by zero\n"); abort(); }
if (_tsc_div_N == -1 && a == INT32_MIN) { fprintf(stderr, "panic: integer overflow\n"); abort(); }
a / _tsc_div_N;
```

> **Почему unsigned cast для signed:** В C signed integer overflow — UB. Компилятор может удалить overflow-чеки при оптимизации. Cast через unsigned делает поведение определённым (unsigned wrap defined by C standard §6.2.5), сохраняя two's-complement семантику.

> **`INT_MIN / -1`:** На x86 эта операция вызывает hardware exception (SIGFPE / #DE). TSClang генерирует runtime guard, который вызывает `abort()` с понятным сообщением. Guard добавляется только для `i32`/`i64` (для `i8`/`i16` C promotion делает overflow менее вероятным).

> **`no-abort` strict rule:** Если включен `no-abort`, `abort()` заменяется на `_tsc_on_panic(msg)` — пользовательский обработчик (см. [Strict Mode](../13-build/13-strict-mode.md#no-abort)).

**safe-math mode** (strict rule `safe-math`): см. [Strict Mode — safe-math](../13-build/13-strict-mode.md#safe-math).

### Binary type inference и integer promotion

TSClang **не использует** полные C integer promotion rules. Вместо этого применяется упрощённый алгоритм (usual arithmetic conversions):

1. Если хотя бы один операнд `f64` → результат `f64`
2. Если хотя бы один операнд `f32` → результат `f32`
3. Для двух integer: **более широкий тип выигрывает**
4. При равной ширине: **unsigned выигрывает**
5. Иначе: тип левого операнда

**Для литералов:** правило то же самое. Литерал без аннотации получает тип number = defaultNumber. При бинарной операции два литерала приводятся к наибольшему типу:

```typescript
let a = 1 + 2;         // number (defaultNumber, f64 на desktop)
let b = 1 + 2.5;       // f64 (2.5 - float, выигрывает)
let c: i32 = 1;        // i32 (явная аннотация)
let d = c + 2;         // i32 (c: i32, литерал 2 приводится к i32)
let e = c + 2.5;       // f64 (2.5 - float, выигрывает)
```

```typescript
let a: i32 = 1;
let b: i32 = 2;
let c = a + b;         // i32 (оба i32)

let d: i32 = 1;
let e: i64 = 2;
let f = d + e;         // i64 (i64 шире i32)

let g: u32 = 1;
let h: i32 = 2;
let i = g + h;         // ❌ error: cannot mix u32 and i32 (same-width mixed signed/unsigned banned)
```

**Banned mixed pairs для `let`-переменных:**

Все same-width mixed signed+unsigned комбинации запрещены для `let`-переменных. В TS нет unsigned — `number + number = number`. C silent conversion signed→unsigned нарушает ожидания TS-разработчика (П2, П3).

**Same-width mixed (signed/unsigned mismatch):**

| Комбинация | Проблема | Решение |
|------------|----------|---------|
| `i8 + u8` | C: результат `u8`, `-1` → `255` | Compile error: use `as` |
| `i16 + u16` | C: результат `u16`, `-1` → `65535` | Compile error: use `as` |
| `i32 + u32` | C: результат `u32`, `-1` → `4294967295` | Compile error: use `as` |
| `i64 + u64` | C: результат `u64`, `-1` → `1.8e19` | Compile error: use `as` |

**Cross-width mixed (unexpected unsigned result in C):**

Нет запрещённых комбинаций — все cross-width mixed безопасны:

| Комбинация | Поведение C | Поведение TSClang |
|------------|-------------|-------------------|
| `i64 + u32` | u32 → i64 (§6.3.1.8: i64 вмещает все u32) | ✅ auto-widen u32 → i64 |
| `u32 + i64` | u32 → i64 | ✅ auto-widen u32 → i64 |

```typescript
let a: i32 = 1;
let b: u32 = 2;
let c = a + b;            // ❌ error: cannot mix i32 and u32: signed/unsigned mismatch, use "as" to specify type
let c = a + (b as i32);   // ✅ явный cast

let d: i64 = 1;
let e: u32 = 2;
let f = d + e;            // ✅ auto-widen: u32 → i64, результат i64

// const/literals exempt — compile-time analysis:
const x: i32 = 1;
const y: u32 = 2;
const z = x + y;           // ✅ — оба const, значения известны
```

> **Обоснование:** C integer promotion для mixed signed+unsigned — известный источник багов. `-1` молча становится `4294967295`. TSClang требует явный `as` для всех same-width mixed комбинаций `let`-переменных. `const`/литералы exempt, потому что компилятор проверяет значения на этапе компиляции.

### Специальные значения: NaN, Infinity

TSClang поддерживает `NaN` и `Infinity` как first-class значения (П2 — TS compat):

```typescript
const x = NaN;           // f64 (NAN in C)
const y = Infinity;      // f64 (INFINITY in C)
const z = -Infinity;     // f64 (-INFINITY in C)

console.log(NaN);        // "NaN"
console.log(Infinity);   // "Infinity"
console.log(-Infinity);  // "-Infinity"

NaN === NaN;             // false (IEEE 754)
NaN !== NaN;             // true
Infinity > 1e308;        // true
-Infinity < -1e308;      // true
```

**Type inference:** `NaN` и `Infinity` выводятся как `number` (= `defaultNumber`, обычно `f64`). На embedded (`defaultNumber = i16`) — ошибка компиляции (float literal not supported, `fpu: false`).

**C-output:**
- `NaN` → `NAN` (macro из `<math.h>`)
- `Infinity` → `INFINITY`
- `-Infinity` → `-INFINITY`

**Number output formatting:** All `f64`/`f32` values printed via `console.log()`, string interpolation, or `Array.join()` use `tsc_format_double()` — a JS-compatible shortest round-trip formatter. This matches JavaScript's `Number.prototype.toString()` behavior exactly:

```typescript
console.log(3.14);              // "3.14"
console.log(Math.PI);           // "3.141592653589793"
console.log(0.1 + 0.2);         // "0.30000000000000004"
console.log(1.0);               // "1"
console.log(NaN);               // "NaN"
console.log(Infinity);          // "Infinity"
```

> **Note:** `f32` values are promoted to `f64` before formatting, so `let x: f32 = 3.14; console.log(x);` prints `"3.140000104904175"` (the shortest f64 representation of the f32 value). This matches the behavior of reading an f32 through an f64 lens.

**`Number.*` built-in constants:**

TSClang provides type-specific integer limits and JS-standard float constants via the `Number.*` namespace. These are compile-time constants — no runtime overhead, no memory usage. Available on all platforms including embedded and retro (П1 — кроссплатформенность).

**Integer limits** (type-specific, from `<stdint.h>`):

| Constant | TSClang type | C macro | Value |
|----------|-------------|---------|-------|
| `Number.MAX_I8` | `i8` | `INT8_MAX` | 127 |
| `Number.MIN_I8` | `i8` | `INT8_MIN` | -128 |
| `Number.MAX_I16` | `i16` | `INT16_MAX` | 32767 |
| `Number.MIN_I16` | `i16` | `INT16_MIN` | -32768 |
| `Number.MAX_I32` | `i32` | `INT32_MAX` | 2147483647 |
| `Number.MIN_I32` | `i32` | `INT32_MIN` | -2147483648 |
| `Number.MAX_I64` | `i64` | `INT64_MAX` | 9223372036854775807 |
| `Number.MIN_I64` | `i64` | `INT64_MIN` | -9223372036854775808 |
| `Number.MAX_U8` | `u8` | `UINT8_MAX` | 255 |
| `Number.MAX_U16` | `u16` | `UINT16_MAX` | 65535 |
| `Number.MAX_U32` | `u32` | `UINT32_MAX` | 4294967295 |
| `Number.MAX_U64` | `u64` | `UINT64_MAX` | 18446744073709551615 |

**JS standard constants** (П2 — TS compatibility):

| Constant | TSClang type | C equivalent | Value |
|----------|-------------|-------------|-------|
| `Number.MAX_SAFE_INTEGER` | `i64` | `9007199254740991LL` | 2^53 − 1 |
| `Number.MIN_SAFE_INTEGER` | `i64` | `(-9007199254740991LL)` | −(2^53 − 1) |
| `Number.MAX_VALUE` | `f64` | `DBL_MAX` | ~1.8e+308 |
| `Number.MIN_VALUE` | `f64` | `__DBL_DENORM_MIN__` | ~5e-324 (smallest positive double — denormal) |
| `Number.EPSILON` | `f64` | `DBL_EPSILON` | ~2.2e-16 |
| `Number.POSITIVE_INFINITY` | `f64` | `INFINITY` | +∞ |
| `Number.NEGATIVE_INFINITY` | `f64` | `(-INFINITY)` | −∞ |
| `Number.NaN` | `f64` | `NAN` | NaN |

> **Note (#314):** `Number.MIN_VALUE` — JS-семантика: наименьший положительный денормал (~5e-324). Это НЕ C `DBL_MIN` (= наименьший нормализованный, ~2.2e-308). Компилируется в `__DBL_DENORM_MIN__` (GCC/clang built-in macro; стандартного `<float.h>` макроса для денормала нет).

**Type-specific float limits** (#314; C-семантика MIN/MIN — наименьший положительный **нормализованный**, в отличие от JS `MIN_VALUE`):

| Constant | TSClang type | C macro | Value |
|----------|-------------|---------|-------|
| `Number.F32_MIN` | `f32` | `FLT_MIN` | ~1.18e-38 |
| `Number.F32_MAX` | `f32` | `FLT_MAX` | ~3.4e+38 |
| `Number.F64_MIN` | `f64` | `DBL_MIN` | ~2.2e-308 |
| `Number.F64_MAX` | `f64` | `DBL_MAX` | ~1.8e+308 |

**Decimal limits** (#314; границы scaled-представления — raw-хранилища decimal, фактическое значение = raw / scale):

| Constant | TSClang type | C constant | Raw boundary |
|----------|-------------|------------|--------------|
| `Number.D8_MIN` / `Number.D8_MAX` | `d8` | `-127` / `127` | ±1.27 (scale 100/2) |
| `Number.D16_MIN` / `Number.D16_MAX` | `d16` | `-32767` / `32767` | ±327.67 |
| `Number.D32_MIN` / `Number.D32_MAX` | `d32` | `-2147483647` / `2147483647` | ±214748.3647 |
| `Number.D64_MIN` / `Number.D64_MAX` | `d64` | `(-9223372036854775807LL - 1)` / `9223372036854775807LL` | ±92233720368.54775807 |

**Size limits** (#314; имена соответствуют реализации — `USIZE_MAX`/`ISIZE_MIN`/`ISIZE_MAX`; имена из раннего плана `MAX_USIZE`/`MIN_ISIZE` не существуют):

| Constant | TSClang type | C macro |
|----------|-------------|---------|
| `Number.USIZE_MAX` | `usize` | `SIZE_MAX` |
| `Number.ISIZE_MIN` | `isize` | `PTRDIFF_MIN` |
| `Number.ISIZE_MAX` | `isize` | `PTRDIFF_MAX` |

**Default-number aliases** (#314):

| Constant | Meaning |
|----------|---------|
| `Number.MAX` | максимум `defaultNumber` (i16-default → `INT16_MAX`, f64-default → `DBL_MAX`, decimal-default → scaled max) |
| `Number.MIN` | минимум `defaultNumber` (i16-default → `INT16_MIN`, f64-default → `-DBL_MAX`, decimal-default → scaled min) |

```typescript
const maxI32: i32 = Number.MAX_I32;      // 2147483647
const minI32: i32 = Number.MIN_I32;      // -2147483648
const maxU8: u8 = Number.MAX_U8;         // 255
const maxSafe: i64 = Number.MAX_SAFE_INTEGER;  // 9007199254740991
const eps: f64 = Number.EPSILON;         // 2.220446049250313e-16
const nan: f64 = Number.NaN;             // NaN
```

> **Design choice:** `MAX_SAFE_INTEGER`/`MIN_SAFE_INTEGER` are `i64` (not `f64` as in JS) because they represent exact integer values that fit in `i64`. This is more precise and useful in TSClang's type system (П3 — better than TS).

> Unknown `Number.*` properties produce a compile error: `TypeError: 'Number.X' is not a known constant`.

**`Number.*` static methods** `[NOT YET]`:
- `Number.isNaN(x)` — strict NaN check
- `Number.isFinite(x)` — strict finite check

**Global functions** `[NOT YET]`:
- `isNaN(x)` — coerces to number first (JS semantics)
- `isFinite(x)` — coerces to number first (JS semantics)

## Конвертация типов
