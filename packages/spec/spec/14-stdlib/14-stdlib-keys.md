# TSClang — std/keys: события клавиатуры

> Spec status: unverified · #330 · PLAN-IO гл. 6

> События клавиатуры на байтовых потоках: layout-независимые коды клавиш,
> декодер ANSI-эскейпов на desktop, `EventReader<KeyEvent>` поверх SPSC-канала.

## Модель

Ввод с клавиатуры — это **события**, а не текст: `KeyEvent` несёт
layout-независимый код клавиши (HID Usage ID — одинаков на любой раскладке)
плюс символ по US-раскладке для печатаемых клавиш. Текстовое чтение строк —
это `std/io` (`readLine`); `std/keys` отвечает на вопрос «какая клавиша и с
какими модификаторами», включая непечатаемые (стрелки, F1–F12, Ctrl+буква).

Читатель — `EventReader<KeyEvent>`: тонкая обёртка над `Channel<KeyEvent>`
(см. `11-concurrency`), `poll()` — буквально `tryReceive()`. Кто наполняет
канал — транспорт платформы:

| Платформа | Транспорт | Наполнение канала |
|-----------|-----------|-------------------|
| desktop (os) | `std/keys.h` | `tsc_keys_events()` читает stdin, ANSI-декодер |
| embedded (AVR) | драйвер юзера | `@isr` + `Channel<KeyEvent>.trySend` |
| wasm / retro | — | E300 на `keyboard.*` |

## Типы (канонические, в runtime.h)

```c
typedef struct { uint16_t code; char key; uint8_t mods; bool down; } KeyEvent;

/* Модификаторы — битовая маска */
#define TSC_MOD_CTRL  1u
#define TSC_MOD_SHIFT 2u
#define TSC_MOD_ALT   4u
#define TSC_MOD_GUI   8u

typedef enum { KeyCode_None = 0, KeyCode_KeyA = 4, /* ... HID Usage IDs ... */
               KeyCode_ArrowUp = 82, KeyCode_LeftCtrl = 224, /* ... */ } KeyCode;

typedef struct { TscChannel_KeyEvent *_inner; } EventReader_KeyEvent;
```

`KeyCode` — полный список USB HID Usage ID (~115 членов): `KeyA`–`KeyZ` (4–29),
`Digit1`–`Digit0` (30–39), `Enter` 40, `Escape` 41, `Backspace` 42, `Tab` 43,
`Space` 44, `F1`–`F12` (58–69), `ArrowRight/Left/Down/Up` (79–82),
`LeftCtrl/Shift/Alt/Gui`–`RightCtrl/Shift/Alt/Gui` (224–231) и т.д. —
см. `runtime.h`. Канал, `opt_KeyEvent` и `EventReader_KeyEvent`
инстанцированы в `runtime.h` для всех таргетов: desktop-декодер и embedded-драйвер
наполняют одну и ту же структуру.

## API

| TSClang | C | Возвращает | Примечание |
|---------|---|-----------|-----------|
| `import { keyboard } from "std/keys"` | `#include "std/keys.h"` | — | include безвреден на embedded (пустой) |
| `keyboard.setRawMode(true\|false)` | `tsc_keys_raw_mode(on)` | `void` | Win32 `SetConsoleMode` / POSIX `tcsetattr` (ICANON/ECHO/ISIG off, VMIN=1); no-op если stdin не tty (pipe раннера) |
| `keyboard.events()` | `tsc_keys_events()` | `EventReader_KeyEvent` | см. «Desktop-семантика» |
| `const ev = events.poll()` | `tsc_event_poll_KeyEvent(&e)` | `KeyEvent \| null` | `if (ev != null)` — сужение, поля без `.value` |
| `events.available()` | `tsc_event_available_KeyEvent(&e)` | `bool` | `!isEmpty()` канала |
| `KeyCode.KeyQ` | `KeyCode_KeyQ` | `u16` | доступ к члену enum |
| `ev.code / ev.key / ev.mods / ev.down` | `ev.value.code / ...` | `u16 / char / u8 / bool` | поля события |

Событие:

- **`code: u16`** — HID Usage ID, layout-независимый. Сравнение с `KeyCode.*` —
  канонический способ обработки.
- **`key: char`** — символ по US-раскладке для печатаемых клавиш (`'a'`, `'Q'`,
  `'5'`), `'\0'` для непечатаемых (стрелки, F-клавиши, чистые модификаторы).
  *PLAN-IO писал `char | null`; упрощено до `'\0'`-маркера — `char` в C не
  nullable, а отдельный `opt_char` удорожал бы каждый доступ.*
- **`mods: u8`** — битовая маска `TSC_MOD_*`; проверка Ctrl: `(ev.mods & 1) != 0`.
- **`down: bool`** — `true` = нажатие. ANSI-последовательности не несут
  key-release, поэтому desktop-транспорт всегда ставит `down = true`
  (ограничение терминала; embedded-драйвер матрицы в шаге 4 даёт реальные
  нажатия/отпускания).

## Desktop-семантика

`tsc_keys_events()` — ленивая инициализация статического канала (ёмкость 128),
затем **batch-чтение**: один цикл `read(0)`/`_read(0)` до EOF и декодирование
всего буфера в канал. Это детерминизм для тестового раннера (stdin подаётся
файлом-пайпом, `setRawMode` там no-op). Интерактивный polling-режим — фаза 8
(#323).

Декодер — стейт-машина по байтам: ground / esc / csi / ss3. Покрывается:
печатаемые `0x20–0x7E` (US-таблица, `Shift` по второй таблице), `0x0D` Enter,
`0x09` Tab, `0x7F` Backspace, `0x01–0x1A` Ctrl+буква (`code = c + 3`),
CSI-последовательности стрелок/Home/End/Insert/Delete/PageUp/PageDown/F1–F12
(`~`-коды 1–24), модификаторы xterm `CSI 1;5x` (биты по `(n-1)`: 1=Shift,
2=Alt, 4=Ctrl), одинокий `ESC` → `Escape` + повторная обработка следующего
байта.

Функция `tsc_keys_feed(buf, n)` публична: точка входа и для embedded-транспорта
(UART RX → декодер) — один и тот же парсер.

## Ограничения платформ

```
import { keyboard, KeyEvent, KeyCode } → ✅ везде (типы канонические, AVR-драйвер юзает их же)
keyboard.setRawMode(...)                → ❌ embedded/wasm: error[E300]
keyboard.events()                       → ❌ embedded/wasm: error[E300]
events.poll() / .available()            → ✅ везде (это канал)
```

На embedded юзер сам создаёт `Channel<KeyEvent>` (static-профиль, BSS) и
наполняет его из `@isr` — паттерн драйвера матричной клавиатуры:

```typescript
import { KeyEvent, KeyCode } from "std/keys";

const events = new Channel<KeyEvent>(8);   // BSS-кольцо, константный init

@isr("PCINT0")
function onPinChange(): void {
    const ev: KeyEvent = { code: KeyCode.KeyA, key: 'a', mods: 0, down: true };
    events.trySend(ev);                    // ISR-safe
}

function main(): void {
    const ev = events.tryReceive();        // opt_KeyEvent
    if (ev != null) console.log(ev.code, ev.down);
}
```

## Тесты

| Кейс | Тип | Что проверяет |
|------|-----|---------------|
| `14-stdlib/keys/desktop-events` | [R] + stdin.txt | q/Q/стрелка/Ctrl+C → `code mods` декодером, сужение `ev != null` |
| `14-stdlib/keys/keycode-match` | [R] + stdin.txt | сравнение с `KeyCode.*`, `ev.key` char-вывод, маска Ctrl |
| `14-stdlib/keys/avr-isr-events` | [F] avr | ISR→Channel→poll: static BSS-канал, KeyEvent-литерал, trySend/tryReceive |
| `14-stdlib/keys/err-keyboard-avr` | [E] | `keyboard.setRawMode` на avr → `error[E300]` |
