# TSClang — std/avr: реализация

> Spec status: unverified · #205

> Детальная спецификация реализации `std/avr` (AVR-специфичный API).
> Реализовано (desktop stubs + AVR platform profile spec).

## Назначение

`std/avr` — низкоуровневый API для AVR-микроконтроллеров (ATmega328P и совместимые).
Только при `--target avr` — ошибка компилятора на desktop/arm/esp32.
Дополняет `std/hal` прямым доступом к периферии (delay, serial, ADC, PWM, interrupts).

## Зависимости

- `<avr/io.h>` — регистры I/O
- `<avr/interrupt.h>` — `sei()`, `cli()`
- `<avr/sleep.h>` — `set_sleep_mode()`, `sleep_mode()`
- `<avr/wdt.h>` — `wdt_reset()`
- `<util/delay.h>` — `_delay_ms()`, `_delay_us()`

## Типы

```c
typedef enum {
    TSC_SLEEP_IDLE        = 0,   // SLEEP_MODE_IDLE
    TSC_SLEEP_ADC         = 1,   // SLEEP_MODE_ADC
    TSC_SLEEP_PWR_DOWN    = 2,   // SLEEP_MODE_PWR_DOWN
    TSC_SLEEP_PWR_SAVE    = 3,   // SLEEP_MODE_PWR_SAVE
    TSC_SLEEP_STANDBY     = 4,   // SLEEP_MODE_STANDBY
    TSC_SLEEP_EXT_STANDBY = 5    // SLEEP_MODE_EXT_STANDBY
} TscSleepMode;
```

## Функции

| TSClang | C-функция | AVR-регистры | Статус |
|---------|-----------|-------------|--------|
| `ADC.read(ch)` | `tsc_adc_read(ch)` | `ADMUX`, `ADCSRA`, `ADC` | ✓ |
| `PWM.setDuty(ch, duty)` | `tsc_pwm_set_duty(ch, duty)` | `OCR0A`/`OCR1A`/… | ✓ |
| `avr.sleep(mode)` | `set_sleep_mode(mode); sleep_mode()` | `SMCR` | ✓ |
| `avr.watchdogReset()` | `wdt_reset()` | WDT | ✓ |
| `analogRead(pin)` | `tsc_adc_read(pin)` | = ADC.read | ✓ |
| `pinMode(pin, mode)` | `tsc_avr_pin_mode(pin, mode)` | `DDRx` | ✓ |
| `digitalWrite(pin, val)` | `tsc_avr_digital_write(pin, val)` | `PORTx` | ✓ |
| `digitalRead(pin)` | `tsc_avr_digital_read(pin)` | `PINx` | ✓ |
| `delay(ms)` | `tsc_avr_delay(ms)` | `_delay_ms` | ✓ |
| `delayMicroseconds(us)` | `tsc_avr_delay_us(us)` | `_delay_us` | ✓ |
| `serialBegin(baud)` | `tsc_avr_serial_begin(baud)` | `UBRR0H/L`, `UCSR0B` | ✓ |
| `serialWrite(str)` | `tsc_avr_serial_write_str(s)` — PROGMEM-safe перегрузка для строк (`STR_LIT` живёт во flash: `capacity == 0` → `pgm_read_byte`) | `UDR0` | ✓ |
| `serialWrite(bytes: u8[])` | `tsc_avr_serial_write(data.data, data.length)` | `UDR0` | ✓ |
| `serialRead()` | `tsc_avr_serial_read()` — блокирующий; вызывать только под gate `serialAvailable()` | `UDR0` | ✓ |
| `serialAvailable()` | `tsc_avr_serial_available()` — неблокирующий | `UCSR0A` | ✓ |
| `analogWrite(pin, val)` | `tsc_avr_analog_write(pin, val)` | `OCRxA`/`OCRxB` | ✓ |
| `interruptEnable()` | `tsc_avr_interrupt_enable()` | `sei()` | ✓ |
| `interruptDisable()` | `tsc_avr_interrupt_disable()` | `cli()` | ✓ |

## Реализация (шаг 3 — только AVR target)

```c
// GPIO через lookup table: pin 0-7 → DDRD/PORTD/PIND, pin 8-13 → DDRB/PORTB/PINB
void tsc_avr_pin_mode(uint8_t pin, uint8_t mode) {
    if (pin < 8) { if (mode) DDRD |= (1<<pin); else DDRD &= ~(1<<pin); }
    else         { if (mode) DDRB |= (1<<(pin-8)); else DDRB &= ~(1<<(pin-8)); }
}

// Serial: ATmega328P USART0
void tsc_avr_serial_begin(uint32_t baud) {
    uint16_t ubrr = F_CPU / 16 / baud - 1;
    UBRR0H = (ubrr >> 8);
    UBRR0L = ubrr;
    UCSR0B = (1<<RXEN0) | (1<<TXEN0);
    UCSR0C = (1<<UCSZ01) | (1<<UCSZ00);   // 8-bit, 1 stop, no parity
}

void tsc_avr_serial_write(const uint8_t *data, size_t len) {
    for (size_t i = 0; i < len; i++) {
        while (!(UCSR0A & (1<<UDRE0)));    // wait TX ready
        UDR0 = data[i];
    }
}

// String overload (#326): AVR string literals live in flash (STR_LIT sets
// capacity == 0, runtime.h PROGMEM convention) — read via pgm_read_byte.
void tsc_avr_serial_write_str(String s) {
    for (size_t i = 0; i < s.length; i++) {
        while (!(UCSR0A & (1<<UDRE0)));
        UDR0 = (s.capacity == 0) ? pgm_read_byte(&s.data[i]) : (uint8_t)s.data[i];
    }
}

uint8_t tsc_avr_serial_read(void) {
    while (!(UCSR0A & (1<<RXC0)));         // wait RX ready — BLOCKING
    return UDR0;                           // call only under serialAvailable() gate
}

bool tsc_avr_serial_available(void) {
    return (UCSR0A & (1<<RXC0)) != 0;      // non-blocking
}

// delay: compile-time constant требуется для _delay_ms
void tsc_avr_delay(uint32_t ms)    { _delay_ms(ms); }
void tsc_avr_delay_us(uint32_t us) { _delay_us(us); }

// analogWrite через Timer PWM (OCR)
void tsc_avr_analog_write(uint8_t pin, uint8_t val) {
    // pin 9 → OC1A, pin 10 → OC1B, pin 3 → OC2B, pin 11 → OC2A
    // настройка TCCR + запись OCRxA/B
}

void tsc_avr_interrupt_enable(void)  { sei(); }
void tsc_avr_interrupt_disable(void) { cli(); }
```

### Одна точка правды: real vs stub (#326)

В `src/runtime/std/avr.h` выбор ветки — по `#ifdef __AVR__` в самом заголовке:
реальная аппаратная реализация на AVR, no-op stubs везде ниже (`gcc` desktop
compile path). Прежняя теневая копия `runtime/platforms/avr/` удалена — корпус
(`-I runtime/`) и пресетные сборки компилируют один и тот же файл, расхождения
стабов невозможны. `runtime/avr/{sleep,wdt}.h` — GNU `#include_next`-диспетчеры:
на AVR подключают системный avr-libc, на desktop подставляют стабы.

### Кодоген serialWrite (#326)

`serialWrite` — special-case в codegen (`calls/conversion.ts`): C-функция
принимает `(ptr, len)`, поэтому для `String` эмитится вызов
`tsc_avr_serial_write_str(s)` (PROGMEM-safe), для `u8[]` —
`tsc_avr_serial_write((x).data, (x).length)`.

## Console-транспорты (#326, PLAN-IO гл. 7)

Собственный вывод рантайма (`tsc_out_*` / `tsc_err_*`) идёт через Writer-семейство,
не через printf. Транспорт выбирается профилем:

| Платформа | Транспорт out/err | Условие компиляции |
|-----------|-------------------|--------------------|
| desktop | `FILE*` stdout/stderr | по умолчанию |
| AVR | UART0 (`UDR0`) | `TSC_CONSOLE_UART && __AVR__` |
| arm | semihosting `SYS_WRITE` (`bkpt 0xAB`) | `TSC_CONSOLE_UART && (__arm__ \|\| __thumb__)` |

Ретаргет в рантайме: `tsc_console_bind(&w)` / `tsc_console_bind_err(&w)`.
На AVR/arm `bind(NULL)` возвращает дефолтный транспорт (UART/semihosting).
Semihosting требует подключённого отладчика; прод без отладчика — свой Writer
через `bind`. stdout/stderr FILE-binding на AVR сохранён (PLAN-IO 7.1) — он
обслуживает пользовательские printf/stdio из libc, а не рантайм.

## std/io на AVR (#327, PLAN-IO фаза 4)

`process.stdin` / `process.stdout` / `process.stderr` на профиле avr — настоящие
`Reader`/`Writer` (`std/io.h`, те же `TSC_CONSOLE_UART`-ветки, что у console),
но **raw** — без трансляции `\n` → `\r\n` (это L2-фича console, не потока).

Транспорт: USART0 (`UCSR0A/UDR0`, тот же, что у console и serialWrite).
Запись: ждать `UDRE0`, писать байт в `UDR0`. Чтение: **блок до первого байта**
(`RXC0`), затем дренаж готовых байтов без блокировки. На UART нет EOF —
`readAll`/`pipe` по stdin не завершатся сами; это ожидаемое поведение железа.

| Вызов | AVR | Причина |
|-------|-----|---------|
| `process.stdout.write(s)` / `writeAll` | ✅ | стек + flash-литералы через `pgm_read_byte` (`_tsc_write_str_bytes`) |
| `process.stdin.read(buf)` | ✅ | блок до байта, дренаж (см. выше) |
| `readAll` / `readLine` по stdin | 🟡 | тянут avr-libc `malloc` (динамический буфер) — на static-аллокаторе недоступны |
| `pipe(stdin, ...)` | 🟡 | чанк 64 байта (стек AVR — сотни байт); из stdin не завершится (нет EOF) |
| `await`-формы | ❌ | профиль avr — `async: "none"` (E303); sync-форма — единственная |

Кодоген: sync member-call `w.write(str)` / `process.stdout.write(str)` →
`_tsc_write_str_bytes(w, s)`; литералы `STR_LIT` на AVR имеют `capacity == 0`
(flash) — хелпер стримит их побайтно через `pgm_read_byte`.

Retro-таргеты без UART (nes, genesis): `process.std*` — ошибка E300.

## Гейты имён (#472)

Механика #469 (E419 + did-you-mean при расстоянии Левенштейна < 3,
lookup-guard для пользовательских символов), распространённая на std/avr.
Прежде `_handleStdAvr` регистрировал **любое** неизвестное имя импорта как
объект `_avr_<name>` — `avr.nonexistent()` и `SleepMode.Bogus` проходили
в C вербатимно (gcc «undeclared»).

- **Import-гейт** — `knownNames` модуля, производный от
  `Object.keys(_AVR_FUNC_MAP)` + `SleepMode` + объекты `avr`/`ADC`/`PWM`
  (карты объявлены выше `STDLIB_MODULES`, список не дрейфит):
  `import { delayy }` → `'std/avr' has no export 'delayy' (known: …) — did
  you mean 'delay'?` на строке импорта. Handler регистрирует объекты
  явно (avr/ADC/PWM only) — неизвестное имя остаётся незарегистрированным.
- **Call-гейт** — карта `_AVR_OBJ_MEMBERS` в `calls/builtin.ts`
  (`avr: sleep, watchdogReset; ADC: read; PWM: setDuty`): известный объект
  с неизвестным членом → `std/avr: avr.nonexistent is not an avr member
  (known: sleep, watchdogReset)`.
- **SleepMode** — закрытая карта в `_avrSleepModeToC` (emit-helpers):
  прежде фолбэк `SLEEP_MODE_<UPPER>` для любого X. `SleepMode.PwrSave` →
  `std/avr: SleepMode.PwrSave is not a sleep mode (known: Idle, ADC,
  PowerDown, PowerSave, Standby, ExtStandby) — did you mean 'PowerSave'?`.
- **Value-позиция** — `const b = avr.sleep;` и прочие member-expr без
  вызова: все члены std/avr call-only, гейт в expr-dispatch (общий с
  std/hal) → `std/avr: avr.sleep is call-only — write 'avr.sleep()'` /
  not-an-avr-member + did-you-mean. См. `14-stdlib-hal.md`, «Гейты имён
  #472».

## Тесты

| Тест | Файл | Статус |
|------|------|--------|
| sleep | `test/cases/14-stdlib/avr/sleep` | ✓ проходит |
| watchdog-reset | `test/cases/14-stdlib/avr/watchdog-reset` | ✓ проходит |
| adc-read | `test/cases/14-stdlib/avr/adc-read` | ✓ проходит |
| pwm-duty | `test/cases/14-stdlib/avr/pwm-duty` | ✓ проходит |
| gpio-digital | `test/cases/14-stdlib/avr/gpio-digital` | ✓ проходит |
| serial-begin | `test/cases/14-stdlib/avr/serial-begin` | ✓ проходит |
| serial-tx-rx-empty | `test/cases/14-stdlib/avr/serial-tx-rx-empty` | ✓ [R] simavr, байт-в-байт |
| serial-read-gated | `test/cases/14-stdlib/avr/serial-read-gated` | ✓ [R] simavr, RX-gate |
| delay | `test/cases/14-stdlib/avr/delay` | ✓ проходит |
| interrupts | `test/cases/14-stdlib/avr/interrupts` | ✓ проходит |
| analog-write | `test/cases/14-stdlib/avr/analog-write` | ✓ проходит |
| console.log × 5 | `test/cases/14-stdlib/console-avr/*` | ✓ [R] simavr, байт-в-байт |
| io-stdout-uart | `test/cases/14-stdlib/avr/io-stdout-uart` | ✓ [R] simavr, sync `process.stdout.write` |
| err-avr-unknown-import | `test/cases/14-stdlib/avr/err-avr-unknown-import` | ✓ [E] #472, import-гейт + подсказка d(delayy, delay)=1 |
| err-avr-unknown-obj-method | `test/cases/14-stdlib/avr/err-avr-unknown-obj-method` | ✓ [E] #472, call-гейт |
| err-sleepmode-unknown-member | `test/cases/14-stdlib/avr/err-sleepmode-unknown-member` | ✓ [E] #472, SleepMode-карта + подсказка d(PwrSave, PowerSave)=2 |
| arm build contract | `test/cases/13-build/platform/build-arm-semihost` | ✓ shim, argv-контракт |
