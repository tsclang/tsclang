# TSClang — std/hal: реализация

> Spec status: unverified · #205

> Детальная спецификация реализации `std/hal` (Hardware Abstraction Layer).
> Реализовано (desktop mock + AVR platform profile spec).

## Назначение

`std/hal` — переносимый API для работы с железом: GPIO, I2C, SPI, UART.
Работает на embedded-таргетах (avr, arm, esp32) через platform profile,
и на desktop как mock (no-op) для unit-тестирования без железа.

## Зависимости

- Embedded: реализуется через `declare module "std/hal"` в platform profile
- Desktop: mock-стаб (no-op) — `src/runtime/std/hal.h`
- Таргет `avr`: требуется `--target avr` (CLI) или `"target": "avr"` (tsc.package.json)

## Типы

```c
typedef enum {
    TSC_PINMODE_INPUT       = 0,
    TSC_PINMODE_OUTPUT      = 1,
    TSC_PINMODE_INPUTPULLUP = 2
} TscPinMode;
```

## Функции

| TSClang | C-функция | Тип возврата | Статус |
|---------|-----------|-------------|--------|
| `GPIO.mode(pin, mode)` | `tsc_gpio_mode(pin, mode)` | `void` | ✓ |
| `GPIO.output(pin)` | `tsc_gpio_output(pin)` | `void` | ✓ |
| `GPIO.input(pin)` | `tsc_gpio_input(pin)` | `void` | ✓ |
| `GPIO.read(pin)` | `tsc_gpio_read(pin)` | `bool` | ✓ |
| `GPIO.write(pin, val)` | `tsc_gpio_write(pin, val)` | `void` | ✓ |
| `I2C.begin()` | `tsc_i2c_begin()` | `void` | ✓ |
| `I2C.write(addr, data)` | `tsc_i2c_write(addr, data.data, data.length)` | `void` | ✓ |
| `I2C.read(addr, n)` | `tsc_i2c_read(addr, n)` | `Array_u8` | ✓ |
| `SPI.begin()` | `tsc_spi_begin()` | `void` | ✓ |
| `SPI.transfer(byte)` | `tsc_spi_transfer(byte)` | `uint8_t` | ✓ |
| `UART.init(opts)` | `tsc_uart_init(baud)` | `void` | ✓ |
| `UART.write(byte)` | `tsc_uart_write(byte)` | `void` | ✓ |
| `UART.read()` | `tsc_uart_read()` | `opt_u8` | ✓ |
| `UART.available()` | `tsc_uart_available()` | `bool` | ✓ |
| `DMA.configure(buf, len)` | `tsc_dma_configure(buf.data, len)` | `void` | ✓ |
| `DMA.start()` | `tsc_dma_start()` | `void` | ✓ |
| `DMA.busy()` | `tsc_dma_busy()` | `bool` | ✓ |

`DMA.configure(buf, len)` принимает любое выражение типа `u8[]` — эмитится как
`<exprC>.data`, member-access валиден в C для переменной, результата вызова и
compound literal; выражение вычисляется один раз. Аргументы обязательны — их
отсутствие даёт `E418`.

`I2C.write(addr, data)` (#468) тоже принимает любое выражение типа `u8[]`:
эмитится как `tsc_i2c_write(addr, <dataC>.data, <dataC>.length)`. Выражение
вычисляется **ровно один раз**: голый идентификатор (переменная или темп
`_arrlit_N`, в который expression-position литерал хойстится ещё в `exprToC`)
сплайнится напрямую; любая другая форма (результат вызова, member-цепочка,
inline compound literal) хойстится в одноразовый темп `Array_u8 _tsc_i2c_buf_N`.
Литерал-аргумент тайпизируется по expected-type `Array_u8` — bare-инференс
тайпил бы hex-элементы в `i16`. Аргументы обязательны — отсутствие data даёт
`E418` (`I2C.write(addr, data) expects an address and a buffer`). Свидетели:
`i2c-write-expr` ([F]: literal + переменная + call-result в одном пине),
`err-i2c-write-no-data` ([E]: E418). [F], а не [R]: desktop-стабы hal —
no-op (нечего ассертить), а на simavr реальный TWI-код `_tsc_twi_start`
крутит TWINT без слейва — раннер бы завис.

**Гейты имён (#469).** Оба пути к вербатим-C закрыты диагностиками `E419`:

- **Известный класс, неизвестный член** — `DMA.stop()` в `_dispatchStdHal`
  после всех веток: распознанный `_halClass` (GPIO/I2C/SPI/UART/DMA) с
  нераспознанным `_halProp` → `std/hal: DMA.stop is not a HAL member (known:
  configure, start, busy)` + did-you-mean при расстоянии Левенштейна < 3
  (конвенция E130, `_editDistance` из emit-helpers). Guard: гейт срабатывает
  только когда `ctx.lookup(класс)` пуст — hal-неймспейсы не являются
  scope-символами (у std/hal нет handler/exports), пользовательский символ
  с таким же именем сохраняет обычную обработку (строго нулевой регресс).
- **Опечатка в import** — `import { DmA } from "std/hal"`: семантика
  декларирует импорты слепо (semantics Import case), codegen никогда не
  валидировал имена → раньше вызов проходил вербатимно (`DmA.stop();` в C).
  Теперь `handleStdlibImport` после platformCheck проверяет опциональное
  поле `knownNames?: string[]` модуля: `'std/hal' has no export 'DmA' (known:
  GPIO, I2C, SPI, UART, DMA, PinMode) — did you mean 'DMA'?`. Поле
  опционально — остальные модули не затронуты (их unknown-name политика уже
  своя: std/nes/keys оставляют имя незарегистрированным → E419 unknown
  identifier на call).

Список known-members — карта `_HAL_MEMBERS` рядом с ветками диспатча,
синхронно с ними. PinMode входит в knownNames (gpio-pinmode легитимно
импортирует его), но не в `_HAL_MEMBERS` — у него нет вызываемых членов.
Свидетели: `err-hal-unknown-method` ([E], без подсказки — d(stop, start)=3),
`err-hal-unknown-class` ([E], с подсказкой d(DmA, DMA)=1).

**Гейты имён #472 — закрытие смежных дыр.** Три оставшихся пути к вербатим-C
закрыты той же механикой (E419 + did-you-mean при d < 3, lookup-guard для
пользовательских символов):

- **PinMode.X** — закрытая карта членов в expr-dispatch (после всех
  sym-веток): `PinMode.OUTPUTT` → `std/hal: PinMode.OUTPUTT is not a PinMode
  member (known: INPUT, OUTPUT, INPUTPULLUP) — did you mean 'OUTPUT'?`.
  Прежний фолбэк `TSC_PINMODE_<UPPER>` эмитил необъявленный C-идентификатор
  для любого X. Guard: пользовательский символ/класс с именем `PinMode`
  забирает имя себе — раньше builtin-ветка молча перекрывала пользовательский
  enum, теперь shadowing работает как в TS.
- **Member-expr без вызова (value-позиция)** — `const b = DMA.busy;`,
  `if (DMA.startt) { }`: hal-классы (гейт `_stdHalImported && !ctx.lookup`)
  и std/avr-объекты (`_isAvrObj`) — не scope-символы, generic-фолбэк эмитил
  dotted-имя вербатимно. Все члены call-only, C-символа для них не существует:
  известный член → `std/hal: DMA.busy is call-only — write 'DMA.busy()'`,
  неизвестный → not-a-HAL-member (known: …) + did-you-mean.
- **std/avr** — import-гейт `knownNames` (производный от `_AVR_FUNC_MAP` +
  `SleepMode` + объекты `avr`/`ADC`/`PWM`), call-гейт `_AVR_OBJ_MEMBERS`,
  закрытая карта `SleepMode` — см. `14-stdlib-avr.md`, «Гейты имён (#472)».

Без импорта `PinMode.X` / `DMA.X` ловит E122 undeclared identifier ещё до
codegen-веток — дыры существуют только при состоявшемся импорте, гейты
#469/#472 их закрывают. Свидетели: `err-pinmode-unknown-member` ([E],
подсказка d(OUTPUTT, OUTPUT)=1), `err-hal-member-expr-value` ([E],
call-only), `err-hal-member-expr-cond` ([E], not-a-member + подсказка
d(startt, start)=1).

**DMA (#340).** Ни один поддерживаемый MCU-профиль пока не имеет DMA-периферии
(ATmega328P — без DMA), поэтому обе ветки `hal.h` (`__AVR__` и desktop)
используют общий честный **instant-completion stub**: `tsc_dma_busy()` возвращает
`false` сразу после `tsc_dma_start()`. Это не mock-обман, а честная семантика
«завершения на месте» — паттерн `configure → start → busy` остаётся корректным
кодом на всех профилях. Профиль с реальным контроллером (ARM DMAC, ESP32 GDMA)
добавит регистровую ветку вместо stub-блока. Событие завершения драйверится
каноническим паттерном **ISR → Channel** (#330), а не колбэком из этого API —
см. `10-async.md`, Паттерн 3 (bulk transfers).

`GPIO.output(pin)` = `GPIO.mode(pin, PinMode.OUTPUT)` — синоним.
`GPIO.input(pin)` = `GPIO.mode(pin, PinMode.INPUT)` — синоним.

## Platform profile mapping (AVR)

```typescript
// @avr/platform/index.d.tsc
declare module "std/hal" {
    enum PinMode { INPUT = 0, OUTPUT = 1, INPUTPULLUP = 2 }

    namespace GPIO {
        function mode(pin: u8, mode: PinMode): void   // DDRx |= (1 << pin)
        function write(pin: u8, val: boolean): void       // PORTx
        function read(pin: u8): boolean                   // PINx
    }
    namespace I2C {
        function begin(): void                         // TWBR + TWSR init
        function write(addr: u8, data: u8[]): void     // TWI protocol
        function read(addr: u8, n: u32): u8[]          // TWI read
    }
    namespace SPI {
        function begin(): void                         // SPCR = (1<<SPE)|(1<<MSTR)|(1<<SPR0)
        function transfer(byte: u8): u8                // SPDR exchange
    }
    namespace UART {
        function init(opts: { baud: u32 }): void       // UBRR0H/L + UCSR0B
        function write(byte: u8): void                  // UDR0
        function read(): u8 | null                      // UDR0 (если RXC0)
        function available(): boolean                  // UCSR0A & RXC0
    }
    namespace DMA {
        function configure(buf: u8[], len: u32): void  // no peripheral on AVR — stub
        function start(): void                          // instant completion
        function busy(): boolean                        // false right after start()
    }
}
```

## Реализация (шаг 3)

### Desktop mock (уже готово)
Все функции — no-op в `src/runtime/std/hal.h`. Компилируется и линкуется без железа.

### AVR platform profile (шаг 3)
Реализация через регистры AVR:
- `tsc_gpio_mode(pin, OUTPUT)`: `DDRx |= (1 << bit)`, lookup table pin → port/bit
- `tsc_gpio_write(pin, val)`: `PORTx |= (1 << bit)` / `PORTx &= ~(1 << bit)`
- `tsc_gpio_read(pin)`: `(PINx >> bit) & 1`
- `tsc_i2c_begin()`: `TWBR = ((F_CPU/100000)-16)/2; TWSR = 0`
- `tsc_spi_begin()`: `SPCR = (1<<SPE)|(1<<MSTR)|(1<<SPR0)`
- `tsc_uart_available()`: `(UCSR0A & (1<<RXC0)) != 0`
- `tsc_dma_*`: периферии на ATmega328P нет — общий instant-completion stub
  (секция после `#endif` в `hal.h`, общая для обеих веток)

## Тесты

| Тест | Файл | Статус |
|------|------|--------|
| gpio-output | `test/cases/14-stdlib/hal/gpio-output` | ✓ проходит |
| gpio-write | `test/cases/14-stdlib/hal/gpio-write` | ✓ проходит |
| gpio-read | `test/cases/14-stdlib/hal/gpio-read` | ✓ проходит |
| uart-init | `test/cases/14-stdlib/hal/uart-init` | ✓ проходит |
| uart-write-read | `test/cases/14-stdlib/hal/uart-write-read` | ✓ проходит |
| spi-transfer | `test/cases/14-stdlib/hal/spi-transfer` | ✓ проходит |
| i2c-write-read | `test/cases/14-stdlib/hal/i2c-write-read` | ✓ проходит |
| gpio-pinmode | `test/cases/14-stdlib/hal/gpio-pinmode` | ✓ проходит |
| uart-available | `test/cases/14-stdlib/hal/uart-available` | ✓ проходит |
| i2c-begin | `test/cases/14-stdlib/hal/i2c-begin` | ✓ проходит |
| spi-begin | `test/cases/14-stdlib/hal/spi-begin` | ✓ проходит |
| err-hal-desktop | `test/cases/14-stdlib/hal/err-hal-desktop` | ✓ проходит |
| dma-busy-flow | `test/cases/14-stdlib/hal/dma-busy-flow` | ✓ проходит |
| dma-bulk-pattern | `test/cases/14-stdlib/hal/dma-bulk-pattern` | ✓ проходит |
| err-dma-desktop | `test/cases/14-stdlib/hal/err-dma-desktop` | ✓ проходит |
| i2c-write-expr | `test/cases/14-stdlib/hal/i2c-write-expr` | ✓ проходит |
| err-i2c-write-no-data | `test/cases/14-stdlib/hal/err-i2c-write-no-data` | ✓ проходит |
| err-hal-unknown-method | `test/cases/14-stdlib/hal/err-hal-unknown-method` | ✓ проходит |
| err-hal-unknown-class | `test/cases/14-stdlib/hal/err-hal-unknown-class` | ✓ проходит |
| err-pinmode-unknown-member | `test/cases/14-stdlib/hal/err-pinmode-unknown-member` | ✓ [E] #472 |
| err-hal-member-expr-value | `test/cases/14-stdlib/hal/err-hal-member-expr-value` | ✓ [E] #472 |
| err-hal-member-expr-cond | `test/cases/14-stdlib/hal/err-hal-member-expr-cond` | ✓ [E] #472 |
