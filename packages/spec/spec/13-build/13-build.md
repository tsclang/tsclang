# TSClang — Система сборки

> Spec status: unverified · #205

## Типы проектов

Четыре вида проектов TSClang — отличаются структурой и полями `tsc.package.json`.

## Executable (приложение)

### Структура

```
myapp/
  tsc.package.json
  src/
    main.tsc
```

### tsc.package.json

```json
{
  "name": "myapp",
  "version": "1.0.0",
  "type": "executable",
  "main": "src/main.tsc"
}
```

**Обязательные поля:**
- `name` — имя пакета
- `version` — версия (semver)
- `type` — `"executable"`
- `main` — точка входа

### main.tsc

```typescript
console.log("Hello world");
```

Top-level код → тело `main()` в C.

## TSClang-библиотека

### Структура

```
mylib/
  tsc.package.json
  index.tsc
  src/
    foo.tsc
    bar.tsc
```

### tsc.package.json

```json
{
  "name": "@myco/mylib",
  "version": "1.0.0",
  "type": "library"
}
```

**Обязательные поля:**
- `name`
- `version`
- `type: "library"`

Декларации `.d.tsc` у TSClang-библиотеки — **генерируемый артефакт сборки**, а не рукописный
файл (как `.d.ts` у TS-библиотек): их создаёт `emit: "dts"`. `tsclang init mylib --library`
кладёт это в шаблон сразу:

```json
{
  "name": "mylib",
  "version": "0.1.0",
  "type": "library",
  "builds": {
    "dts": { "main": "index.tsc", "emit": "dts", "outDir": "build/dts" }
  },
  "scripts": {
    "dts": "tsclang build --build dts"
  }
}
```

`builds.<name>.main` — entry point конкретной сборки, переопределяет верхний уровень
(полезно библиотекам без собственного `main`).

### index.tsc

```typescript
export { foo } from "./src/foo.tsc";
export { bar } from "./src/bar.tsc";
```

`index.tsc` — реэкспорт публичного API. Потребитель импортирует:
```typescript
import { foo, bar } from "@myco/mylib";
```

**Примечание:** `"main"` опционален. Если не указан, компилятор ищет `index.tsc` по конвенции.

## C-wrapper (обёртка над C-библиотекой)

### Имя в реестре

Официальные C-wrapper публикуются в scope `@tsc/`:

```
@tsc/sqlite3    — декларации для SQLite3
@tsc/openssl    — декларации для OpenSSL
@tsc/libcurl    — декларации для libcurl
```

Пользователь может опубликовать альтернативы в своём scope:

```
@vasya/sqlite3     — альтернативные декларации
@company/openssl   — корпоративные декларации
```

### Структура

```
sqlite3/
  tsc.package.json
  index.d.tsc
```

### tsc.package.json

```json
{
  "name": "@tsc/sqlite3",
  "version": "1.0.0",
  "type": "declaration"
}
```

### index.d.tsc

```typescript
declare link {
    libs: ["sqlite3"];
    pkg_config: "sqlite3";
}

declare opaque type SqliteDb {
    destructor: sqlite3_close;
}

declare opaque type SqliteStmt {
    destructor: sqlite3_finalize;
}

declare function sqlite3_open(path: string): SqliteDb throws SqliteError;
declare function sqlite3_errmsg(db: Ref<SqliteDb>): Ref<string>;

declare function sqlite3_prepare_v2(
    db: Ref<SqliteDb>,
    sql: string,
    out stmt: Mut<SqliteStmt>
): i32;

declare function sqlite3_step(stmt: Ref<SqliteStmt>): i32;
declare function sqlite3_column_int(stmt: Ref<SqliteStmt>, col: i32): i32;
declare function sqlite3_column_text(stmt: Ref<SqliteStmt>, col: i32): Ref<string>;

declare const SQLITE_OK: i32 = 0;
declare const SQLITE_ROW: i32 = 100;
declare const SQLITE_DONE: i32 = 101;
```

**Содержимое — только декларации, тела запрещены:**

| Разрешено | Запрещено |
|-----------|-----------|
| `declare function` | функции с телом `{ ... }` |
| `declare const` | `let` / `const` с инициализацией |
| `declare opaque type` | классы с методами |
| `declare link` | `` native `...` `` блоки |
| `declare type` | обычный код |

```typescript
// ✅ корректно
declare function sqlite3_open(path: string): SqliteDb throws SqliteError
declare const SQLITE_OK: i32 = 0

// ❌ ошибка компилятора
declare function sqlite3_open(path: string): SqliteDb {
    // error: .d.tsc cannot contain function bodies
    // hint: move implementation to a .tsc wrapper file
}
```

Для inline C wrapper — обычный `.tsc` файл:
```typescript
// sqlite3-wrapper.tsc (НЕ .d.tsc)
import { sqlite3_open, SqliteDb } from "./sqlite3.d"

export function openSafe(path: string): SqliteDb throws IOError {
    native `
        ${SqliteDb} db = sqlite3_open(${path});
        if (!db) tsc_throw(IOError, "failed to open database");
        ${return} db;
    `
}
```

**Ownership в FFI:**
- `T` (без Ref/Mut) — owned, деструктор вызовется автоматически
- `Ref<T>` — borrowed, деструктор не вызывается
- `Mut<T>` — mutable borrow

### Импорты в .d.tsc файлах

`.d.tsc` файлы содержат только декларации — они добавляют типы в окружение, но не экспортируют значения.

Для разделения declarations по файлам используется **side-effect import**:

```typescript
// index.d.tsc
import "./types.d.tsc";
import "./functions.d.tsc";
```

```typescript
// types.d.tsc
declare opaque type SqliteDb { destructor: sqlite3_close }
declare opaque type SqliteStmt { destructor: sqlite3_finalize }
```

```typescript
// functions.d.tsc
declare function sqlite3_open(path: string): SqliteDb throws SqliteError
declare function sqlite3_step(stmt: Ref<SqliteStmt>): i32
```

**Side-effect import** (`import "./file"`) загружает декларации в контекст компиляции без экспорта.

Это стандартный паттерн для `.d.tsc`:
- `declare platform {}` — декларация в глобальное окружение
- `declare module "std/libc" {}` — декларация в окружение модуля
- `declare opaque type` / `declare function` — декларации типов и функций

### Локальные декларации

Для переопределения или расширения деклараций библиотек — локальный `.d.tsc` файл и относительный импорт.

**Структура**:

```
myproject/
  tsc.package.json
  src/
    main.tsc
  types/
    sqlite3/
      sqlite3.d.tsc         ← своя декларация
      sqlite3-ext.d.tsc     ← расширение (declaration merging)
```

**Полная замена**:

```typescript
// types/sqlite3.d.tsc
declare link {
    libs: ["sqlite3"]
    pkg_config: "sqlite3"
}

declare opaque type SqliteDb {
    destructor: sqlite3_close
}

declare function sqlite3_open(path: string): SqliteDb throws SqliteError
declare function sqlite3_my_custom_func(db: Ref<SqliteDb>): i32
```

```typescript
// src/main.tsc
import { sqlite3_open, sqlite3_my_custom_func } from "./types/sqlite3"
```

**Расширение (declaration merging)**:

```typescript
// types/sqlite3-ext.d.tsc
declare module "@tsc/sqlite3" {
    function sqlite3_backup_init(
        dest: Ref<SqliteDb>,
        src: Ref<SqliteDb>
    ): SqliteBackup
}
```

```typescript
// src/main.tsc
import { sqlite3_open } from "@tsc/sqlite3"
import "../types/sqlite3-ext"  // side-effect import добавляет sqlite3_backup_init

const backup = sqlite3_backup_init(db, db)
```

### Как работает компиляция

**C-wrapper не компилируется отдельно.** Это metadata, не код.

При компиляции потребителя:

**1. C-output (у потребителя):**

```c
// build/c/main.c
#include <stdint.h>

typedef struct SqliteDb SqliteDb;
typedef struct SqliteStmt SqliteStmt;

extern SqliteDb* sqlite3_open(const char* path);
extern int sqlite3_prepare_v2(SqliteDb* db, const char* sql, SqliteStmt** stmt);
extern int sqlite3_step(SqliteStmt* stmt);
extern const char* sqlite3_column_text(SqliteStmt* stmt, int col);
```

**2. CMakeLists.txt (у потребителя):**

```cmake
# из declare link { libs: ["sqlite3"]; pkg_config: "sqlite3" }
find_package(PkgConfig REQUIRED)
pkg_check_modules(SQLITE3 REQUIRED sqlite3)
target_include_directories(myapp PRIVATE ${SQLITE3_INCLUDE_DIRS})
target_link_libraries(myapp PRIVATE ${SQLITE3_LIBRARIES})
```

**3. Автоматический cleanup:**

```c
void myFunction() {
    SqliteDb* db = sqlite3_open("test.db");
    SqliteStmt* stmt = NULL;
    sqlite3_prepare_v2(db, "SELECT ...", &stmt);
    sqlite3_step(stmt);
    
cleanup:  // сгенерировано автоматически
    if (stmt) sqlite3_finalize(stmt);
    if (db) sqlite3_close(db);
}
```

### Публикация C-wrapper

#### Команда

```bash
tsclang publish
```

#### Что проверяется

1. `name` в формате `@scope/package`
2. `version` в формате semver
3. `index.d.tsc` существует
4. Все `declare opaque type` имеют `destructor`
5. Все `declare function` используют корректные типы

#### Что публикуется

```
@tsclang/sqlite3@1.0.0/
  tsc.package.json
  index.d.tsc
```

Без `.c`-исходников — C-библиотека подключается из системы. Заголовки `.h` архив нести может: они нужны пакетам платформ (`include/`).

#### Использование

**Установка:**

```bash
tsclang install @tsclang/sqlite3
```

**tsc.package.json потребителя:**

```json
{
  "dependencies": {
    "@tsc/sqlite3": "^1.0.0"
  }
}
```

**Импорт:**

```typescript
import { sqlite3_open, sqlite3_prepare_v2, sqlite3_step, 
         sqlite3_column_text, SQLITE_ROW, SqliteDb, SqliteStmt } from "@tsc/sqlite3";

const db = sqlite3_open("test.db");

let stmt: SqliteStmt;
sqlite3_prepare_v2(db, "SELECT name FROM users", stmt);

while (sqlite3_step(stmt) === SQLITE_ROW) {
    const name = sqlite3_column_text(stmt, 0);
    console.log(name);
}
```

### Link конфигурация

C-wrapper должен указать, откуда брать C-библиотеку. Конфигурация в `tsc.package.json` в поле `link`.

#### Режимы линковки

| Режим | Описание |
|-------|----------|
| `system` | Библиотека установлена в системе (pkg-config, libs) |
| `bundled` | Исходники/библиотека внутри пакета |
| `fetch` | Скачать по URL/git при установке |

#### System (системная библиотека)

```json
{
  "name": "@tsc/openssl",
  "version": "1.0.0",
  "type": "declaration",
  "link": {
    "mode": "system",
    "pkg_config": "openssl"
  }
}
```

Генерирует в CMakeLists.txt потребителя:
```cmake
find_package(PkgConfig REQUIRED)
pkg_check_modules(OPENSSL REQUIRED openssl)
target_include_directories(myapp PRIVATE ${OPENSSL_INCLUDE_DIRS})
target_link_libraries(myapp PRIVATE ${OPENSSL_LIBRARIES})
```

#### Bundled (исходники в пакете)

```json
{
  "name": "@tsc/sqlite3",
  "version": "1.0.0",
  "type": "declaration",
  "link": {
    "mode": "bundled",
    "sources": ["lib/sqlite3.c"],
    "includes": ["lib"]
  }
}
```

Исходники компилируются вместе с проектом потребителя.

#### Fetch (скачать при установке)

```json
{
  "name": "@tsc/sqlite3",
  "version": "1.0.0",
  "type": "declaration",
  "link": {
    "mode": "bundled",
    "fetch": {
      "url": "https://www.sqlite.org/2024/sqlite-amalgamation-3450000.zip",
      "strip": 1
    },
    "sources": ["sqlite3.c"],
    "includes": ["."]
  }
}
```

Варианты `fetch`:

| Поле | Описание | Пример |
|------|----------|--------|
| `url` | URL архива | `"https://..."` |
| `git` | Git репозиторий | `"https://github.com/user/repo.git"` |
| `tag` | Git тег | `"v1.0.0"` |
| `commit` | Git коммит | `"a1b2c3d"` |
| `subdir` | Подпапка в репозитории | `"src"` |
| `strip` | Убрать уровней папок из архива | `1` |

При `tsclang install`:
1. Скачать по URL/git в кэш
2. Распаковать
3. При сборке использовать `sources`

#### Build (сборка исходников)

Для библиотек, требующих сборку (configure/make/cmake):

```json
{
  "link": {
    "mode": "bundled",
    "fetch": {
      "git": "https://github.com/example/lib.git",
      "tag": "v1.0.0"
    },
    "build": {
      "commands": ["./configure", "make"]
    },
    "sources": ["lib/libfoo.a"],
    "includes": ["include"]
  }
}
```

| Тип библиотеки | `build` | Пример |
|----------------|---------|--------|
| Amalgamation (один .c) | не нужен | SQLite |
| Makefile | `["make"]` | простые |
| CMake | `["cmake -B build", "cmake --build build"]` | сложные |
| Configure + Make | `["./configure", "make"]` | автоconf |

#### Стандартные платформы для link

#### Embedded с разными чипами

```json
{
  "link": {
    "platforms": {
      "avr": {
        "mcus": {
          "atmega328p": {
            "sources": ["src/avr/atmega328.c"],
            "cflags": ["-mmcu=atmega328p", "-DF_CPU=16000000UL"]
          },
          "atmega2560": {
            "sources": ["src/avr/atmega2560.c"],
            "cflags": ["-mmcu=atmega2560", "-DF_CPU=16000000UL"]
          }
        }
      },
      "arm": {
        "mcus": {
          "stm32f103": {
            "sources": ["src/arm/stm32f1.c"],
            "cflags": ["-mcpu=cortex-m3", "-mthumb"]
          },
          "stm32f407": {
            "sources": ["src/arm/stm32f4.c"],
            "cflags": ["-mcpu=cortex-m4", "-mthumb", "-mfpu=fpv4-sp-d16"]
          }
        }
      }
    }
  }
}
```

При сборке проекта с `"target": "avr"`, `"mcu": "atmega328p"` — берётся соответствующая конфигурация.

#### Полный пример

```json
{
  "name": "@tsc/openssl",
  "version": "1.0.0",
  "type": "declaration",
  "link": {
    "platforms": {
      "desktop": {
        "system": {
          "pkg_config": "openssl"
        }
      },
      "windows": {
        "system": {
          "libs": ["libssl", "libcrypto"],
          "includes": ["C:/OpenSSL/include"]
        }
      },
      "arm": {
        "mcus": {
          "stm32f103": {
            "sources": ["embedded/mbedtls.c"],
            "includes": ["embedded"]
          },
          "stm32f407": {
            "sources": ["embedded/mbedtls.c"],
            "includes": ["embedded"],
            "cflags": ["-mfpu=fpv4-sp-d16"]
          }
        }
      },
      "avr": {
        "sources": ["embedded/tinycrypt.c"],
        "includes": ["embedded"]
      }
    }
  }
}
```

#### declare link в index.d.tsc

При наличии `link` в `tsc.package.json`, `declare link` в `index.d.tsc` можно убрать или оставить для документации:

```typescript
// index.d.tsc — без declare link, всё в tsc.package.json

declare opaque type SqliteDb {
    destructor: sqlite3_close;
}

declare function sqlite3_open(path: string): SqliteDb throws SqliteError;
// ...
```

## Platform profile

### Структура

```
platform/
  tsc.package.json
  index.d.tsc
```

### tsc.package.json

```json
{
  "name": "@nes/platform",
  "version": "1.0.0",
  "type": "platform",
  "platform": {
    "profile": "nes",
    "toolchains": {
      "cc65": {
        "version": "2.19",
        "downloads": {
          "win32-x64": { "url": "...", "sha256": "...", "size": 6 },
          "linux-x64":  { "url": "...", "sha256": "...", "size": 4 }
        }
      }
    },
    "builds":  { "nes": { "profile": "nes", "emit": "c", "outDir": "build/nes" } },
    "scripts": { "dev": "...", "dist": "..." }
  }
}
```

**Обязательные поля:**
- `name`
- `version`
- `type: "platform"`

**Секция `platform`** — дистрибутив платформы:

- `profile` — имя профиля; сам профиль живёт в `index.d.tsc` (`declare platform { ... }`), секция его не дублирует;
- `toolchains.<имя>.downloads.<os-arch>` — `{url, sha256, size}` для скачивания тулчейна в `~/.tsclang/platforms/<платформа>@<версия>/<тулчейн>@<версия>/` (архив `.tar.gz`, распаковка системным `tar`, проверка sha256 обязательна). `url` — `http(s)` или `file://` (локальные зеркала, офлайн-фикстуры). `<платформа>` материализуется как имя билда: официальный scope без префикса (`@tsclang/desktop` → `desktop@1.0.0`), чужой — `scope-name` (`@nes/zxdev` → `nes-zxdev@0.3.1`; `:` в NTFS-путях запрещено);
- `builds` / `scripts` — пресеты конфигураций и задач с **непрефиксованными внутренними именами**; префиксы и итоговые имена вычисляет установщик (см. «Подключение к проекту»).

**Валидация** (`validate-config` / `init`): пара `type: "platform"` ↔ секция `platform` неразделима — у платформы без секции ошибка `platform package requires a 'platform' section`, секция у любого другого типа — `'platform' section is only allowed for type "platform"` (пиннинг тулчейнов проекта живёт в `builds.<n>.toolchain`). Схема секции: `profile` — непустая строка (обязательна), `toolchains.<имя>` — `{version, downloads}` с ≥1 записью `os-arch → {url (http/https/file), sha256 (64 hex), size? (МБ)}`, `builds` — ≥1 пресета с ключами из `VALID_BUILD_KEYS`, `scripts` — непустые строки.

---

## Разделение ответственности

| Аспект | Кто отвечает |
|--------|--------------|
| `toolchain` | Platform profile / Проект |
| `target` / `mcu` | Проект |
| `heap`, `fpu`, `stack_size` | Platform profile |
| `sources`, `cflags`, `libs` | Библиотека (C-wrapper) |

**Библиотека** не определяет:
- Какой компилятор использовать
- Параметры платформы
- Toolchain file

**Platform profile** определяет:
- Какой toolchain
- Возможности платформы
- Доступный subset std/libc

**Проект** выбирает:
- Какой profile использовать
- Какой target / mcu

---

## Что НЕ входит в ответственность библиотеки

| Аспект | Ответственность | Где настраивается |
|--------|-----------------|-------------------|
| `toolchain` | Проект / Platform profile | `tsc.package.json` проекта или `@scope/platform` |
| `target` / `mcu` | Проект | `tsc.package.json` → `builds.*.target` |
| Platform profile | Отдельный пакет | `@nes/platform`, `@spectrum/platform`, локальный `.d.tsc` |

Библиотека декларирует:
- Какие `sources` / `includes` использовать
- Какие `cflags` нужны
- Какие `libs` линковать

Библиотека **не** определяет:
- Какой компилятор использовать (`avr-gcc`, `cc65`, `clang`)
- Параметры платформы (`heap`, `fpu`, `stack_size`)
- Toolchain file для CMake

Это разделяет ответственности:
- **Библиотека** = "вот мой код, вот мои флаги"
- **Проект** = "я собираюсь под AVR, использую avr-gcc"
- **Platform profile** = "для NES нужен cc65 + этот toolchain.cmake"

---

## Сводная таблица

| Аспект | Executable | TSClang-библиотека | C-wrapper | Platform profile |
|--------|------------|-------------------|-----------|------------------|
| `"type"` | не указан | `"library"` | `"library"` | `"platform"` |
| `"name"` | любое | `@scope/name` | `@scope/name` | `@scope/name` |
| `"main"` | **обязательно** | опционально | опционально | не нужно |
| Entry файл | `src/main.tsc` | `index.tsc` | `index.d.tsc` | `index.d.tsc` |
| Содержимое | код + top-level | код + export | только declare, `declare opaque type`, `declare function` | `declare platform {}`, subset std/libc |
| Публикация | `.exe` | `.tsc` + `.a` | только `.d.tsc` | `.d.tsc` + toolchain |


## Build Profiles

Именованные профили сборки в `tsc.package.json`:

```json
{
  "builds": {
    "desktop": {},
    "avr": {
      "target": "avr",
      "mcu": "atmega328p",
      "defaultNumber": "f32"
    },
    "release": {
      "optimize": "O2"
    }
  }
}
```

## tsc.package.json — поля

**Пример:**

```json
{
  "name": "@myco/mylib",
  "version": "1.0.0",
  "description": "My awesome TSClang library",
  "author": "My Company <contact@myco.com>",
  "license": "MIT",
  "keywords": ["database", "sqlite"],
  "repository": {
    "type": "git",
    "url": "https://github.com/myco/mylib.git"
  },
  "tscVersion": ">=0.1.0",
  "files": ["index.tsc", "src/"],
  "type": "library",
  "dependencies": {
    "@tsc/sqlite3": "^1.0.0"
  },
  "devDependencies": {
    "@tsc/test": "^1.0.0"
  },
  "builds": {
    "desktop": {
      "emit": "binary",
      "outDir": "build/desktop",
      "optimize": "O2"
    },
    "avr": {
      "target": "avr",
      "mcu": "atmega328p",
      "toolchain": "avr-gcc",
      "optimize": "Os",
      "binaryMode": "small",
      "emit": "hex",
      "outDir": "build/avr"
    }
  }
}
```

**Основные поля:**

| Поле | Обязательно | Описание |
|------|-------------|----------|
| `name` | да | Имя пакета (`@scope/name` для библиотек) |
| `version` | да | Версия в формате semver |
| `type` | нет | `"executable"` (дефолт), `"library"`, `"platform"` |
| `main` | для exe | Entry point файл; для library — опционален, но разрешён (npm-модель, #253): если указан, пакетные импорты входят через него |
| `dependencies` | нет | Зависимости пакета |
| `devDependencies` | нет | Зависимости разработки, в продакшене не устанавливаются |
| `overrides` | нет | Override версий зависимостей |

**Метаданные (для реестра):**

| Поле | Описание |
|------|----------|
| `description` | Краткое описание пакета |
| `author` | Автор (имя или `"Name <email>"`) |
| `license` | Лицензия (`"MIT"`, `"Apache-2.0"`, `"GPL-3.0"`) |
| `keywords` | Массив ключевых слов для поиска |
| `repository` | Репозиторий: `{ "type": "git", "url": "..." }` |
| `homepage` | URL домашней страницы |
| `bugs` | URL для баг-репортов: `{ "url": "..." }` |
| `tscVersion` | Требуемая версия TSClang (`">=0.1.0"`) |
| `files` | Файлы для публикации (массив путей). `devDependencies` исключаются автоматически. |

**Пять типов проектов:**

| Тип | Описание | `"type"` | Entry point |
|-----|----------|----------|-------------|
| **Executable** | Приложение | `"executable"` | `"main"` (обязательно) |
| **TSClang-библиотека** | Библиотека на TSClang | `"library"` | `index.tsc` (конвенция) |
| **C-wrapper** | Обёртка над C-библиотекой | `"declaration"` | `index.d.tsc` |
| **Platform profile** | Профиль платформы | `"platform"` | `index.d.tsc` |
| **Package** | Родовый пакет (метаданные без спец-поведения) | `"package"` | — |

`"type"` — обязательное поле: `executable | library | declaration | platform | package`.
TSClang-библиотека и C-wrapper различаются явным типом, а не сниффингом entry-файла:
у library исходник — `index.tsc`, а `.d.tsc` — **генерируемый артефакт сборки** (`emit: "dts"`);
у declaration `index.d.tsc` — рукописный исходник (только `declare`-конструкции).

`"type"` управляет поведением:

| Значение | Поведение |
|----------|-----------|
| `"executable"` | компилятор ищет entry point (`main`, обязательно), ошибка если не найден |
| `"library"` | entry point не обязателен, генерируются только `.h` + `.a`/`.so`; декларации `.d.tsc` — через `builds` с `emit: "dts"`. `main` опционален, но разрешён (npm-модель, #253): валидатор не отвергает его, а пакетные импорты библиотеки входят через него |
| `"declaration"` | C-wrapper: только рукописные `index.d.tsc` (`declare function/const/opaque/link`) |
| `"platform"` | платформенный профиль — только `declare platform {}` и `declare module`, без кода |
| `"package"` | родовый: без спец-поведения (метаданные, зависимости) |

```json
// явная библиотека
{
  "name": "mylib",
  "version": "1.0.0",
  "type": "library"
}

// явный executable с entry point
{
  "name": "myapp",
  "version": "1.0.0",
  "type": "executable",
  "main": "src/main.tsc"
}

// overrides — принудительная версия при конфликте зависимостей
{
  "name": "myapp",
  "version": "1.0.0",
  "overrides": {
    "@myco/utils": "2.1.0"
  }
}
```

## Поля build конфига

Именованные конфигурации для разных платформ.

| Поле | Описание | Дефолт |
|------|----------|--------|
| `target` | Целевая платформа (`"avr"`, `"arm"`, `"x86-64"`) | текущая платформа |
| `mcu` | Конкретный чип (`"atmega328p"`, `"stm32f103"`) | — |
| `arch` | Архитектура (`"avr"`, `"arm"`, `"desktop"`, `"6502"`) | — |
| `toolchain` | Компилятор (`"avr-gcc"`, `"cc65"`, `"arm-none-eabi-gcc"`) | — |
| `toolchainFile` | Путь к CMake toolchain file | — |
| `profile` | Platform profile пакет (`"@nes/platform"`) | — |
| `optimize` | Уровень оптимизации (`"O0"`, `"O1"`, `"O2"`, `"O3"`, `"Os"`) | `O0` |
| `defaultNumber` | Тип для `number` (`"f64"`, `"f32"`, `"i32"`) | `f64` |
| `binaryMode` | `"normal"` / `"small"` (type erasure) | `"normal"` |
| `emit` | тип вывода: `"c"`, `"binary"`, `"exec"`, `"so"`, `"hex"`, `"flash"`, `"wasm"`, `"cmake"`, `"dts"` | `"c"` |
| `outDir` | директория вывода | `./build/<name>` |
| `main` | entry point файл (override верхнего уровня) | наследует |
| `sdk` | Apple SDK для ios-сборки (`"iphonesimulator"` / `"iphoneos"`) | `iphonesimulator` |
| `async` | планировщик async (`"libuv"`, `"state_machine"`, `"none"`) — те же значения, что у флага `--async`; CLI-флаг перекрывает пресет (#287) | — (busy-spin по умолчанию) |
| `stringBufferSize` | размер static buffer (байт) для string escape analysis на embedded | `64` |
| `flash` | конфигурация прошивки (объект, см. ниже) | — |
| `command` | shell-команда после успешной сборки (см. ниже) | — |

**`flash`** — конфигурация прошивки для `--emit flash`. Pipeline: `.tsc` → `.c` → `.elf` → `.hex` → flash через avrdude. Требует `avr-gcc`, `avr-objcopy` и `avrdude` (изолированный кеш платформы `@tsclang/avr` или явный пин `builds.<n>.toolchain`; голый вызов без того и другого — `ConfigError: --emit hex requires a toolchain 'avr-gcc' — none is configured` с инструкцией install-or-pin, exit 1, #282). Итоговая команда: `avrdude -c <programmer> -p <mcu> -P <port> [-b <baud>] [<extraFlags>…] -U flash:w:<hex>:i`.

| Поле | Тип | Обязательное | Описание |
|------|-----|-------------|----------|
| `programmer` | `string` | да | Тип программатора (`"arduino"`, `"stk500v1"`, `"usbasp"`, и т.д.) → флаг `-c` |
| `port` | `string` | да | Порт подключения (`"COM3"`, `"/dev/ttyUSB0"`, и т.д.) → флаг `-P` |
| `baud` | `number` | нет | Скорость передачи → флаг `-b` |
| `extraFlags` | `string[]` | нет | Дополнительные флаги avrdude |

Пример:

```jsonc
{
  "builds": {
    "uno": {
      "target": "avr",
      "profile": "avr",
      "mcu": "atmega328p",
      "emit": "flash",
      "flash": {
        "programmer": "arduino",
        "port": "/dev/ttyUSB0",
        "baud": 115200
      }
    }
  }
}
```

`flash` — build/deploy concern, не capability. Не входит в `declare platform`.

**`command`** — пост-билд hook: shell-команда, выполняемая после **успешной** сборки (провал сборки — команда не выполняется). CLI-флаг `--command "<cmd>"` перекрывает манифестное значение. Безопасность: команда читается только из корневого `tsc.package.json` проекта — манифесты установленных зависимостей для сборок не читаются; уровень доверия — «скрипты в собственном package.json».

Семантика:

- Команду выполняет shell хоста: `cmd` на Windows, `/bin/sh` на Unix. Синтаксис платформозависим и лежит на совести автора команды (как `flash.programmer`/`flash.port`): на Windows путь к бинарю — `out\hello` (cmd не понимает `./` и прямые слеши), на Unix — `./out/hello`.
- Переменные окружения команды: `TSC_OUT_DIR` — абсолютный путь к каталогу вывода; `TSC_C_FILE` — абсолютный путь к сгенерированному `.c` (когда emit его пишет); `TSC_TOOLS` — bin-каталоги изолированных тулчейнов платформы (разделённые path-delimiter хоста), они же добавлены в начало `PATH` команды — тулчейн вызывается по имени; `TSC_PLATFORM` — имя платформы (профиля) текущей сборки, без профиля — `desktop`. Скрипты платформ не хардкодят пути: `zcc "$TSC_C_FILE" -o "$TSC_OUT_DIR/game.tap"`.
- Разовая сборка: код выхода команды становится кодом выхода CLI.
- `--watch`: перед пересборкой дерево процессов прошлой команды завершается (`taskkill /T` на Windows, SIGTERM группе процессов на Unix), после успешной пересборки команда запускается заново; провалившаяся пересборка не трогает работающий процесс.
- Команда не меняет `--emit` и не является ступенью лестницы: это ортогональный люк (произвольная shell-команда после сборки). Сама лестница описана выше: desktop `c`/`binary`/`exec`, embedded `hex`/`flash` — `exec` и `flash` сами выполняют действие последней мили.

Запуск по таргетам:

| Таргет | Как запускать |
|--------|---------------|
| desktop | `--emit exec` — запуск собранного артефакта без shell (синтаксис пути не зависит от платформы) |
| avr | `--emit flash` — прошивка через avrdude, команда не нужна |
| wasm | страница/движок подключает `.wasm` из каталога вывода; открыть: `--command "firefox %TSC_OUT_DIR%\hello.js"` |
| nes | эмулятор или картридж — через `--command` (в разработке) |

**`scripts`** — именованные задачи проекта для `tsclang run` (npm-модель). Top-level ключ манифеста:

```json
{
  "scripts": {
    "dev":   "tsclang build src/main.tsc --watch --emit exec",
    "build": "tsclang build --build uno",
    "flash": "tsclang build --build uno --emit flash",
    "test":  "tsclang test"
  }
}
```

Семантика `tsclang run`:

- `tsclang run` без аргумента — список скриптов, exit 0. `tsclang run <name>` — выполнение `scripts.<name>` через shell хоста (`cmd` на Windows, `/bin/sh` на Unix — как у `command`); код выхода скрипта становится кодом выхода CLI. Неизвестное имя: `ConfigError: unknown script 'x'; available: ...`, exit 1. Без `tsc.package.json` — ошибка `tsclang run: requires a tsc.package.json`, exit 1.
- Внутри скриптов команда `tsclang` всегда вызывает этот же CLI: `run` добавляет в `PATH` временную обёртку (self-shim, аналог `node_modules/.bin` у npm) — глобальная установка не нужна.
- Безопасность — как у `command`: скрипты читаются только из корневого `tsc.package.json` проекта; манифесты установленных зависимостей не читаются.
- Развод с `builds.<name>.command`: `command` — «что сделать после этой сборки автоматически» (привязан к сборке), `scripts` — «что человек/CI вызывает явно по имени» (может не собирать вовсе: `lint`, `size`, `deploy`).
- Архитектурный принцип: события сборки (watch, перезапуск артефакта, пост-билд действие) обслуживает сам `build` флагами `--watch`/`--emit exec`/`--command`; `scripts` — только слой именования поверх. Подписки на «пересборка успешна» из скрипта нет намеренно: новая событийная потребность решается флагом/эмитом `build`, а не скриптом. Поэтому `tsclang run dev` (`build --watch --emit exec`) работает полностью — build сам пересобирает и перезапускает артефакт при каждом изменении.
- Схема: объект из непустых строк; `validate-config` отвергает не-объект и не-строковые значения (`scripts.<name> must be a non-empty string`).
- Не поддерживается (намеренно): pre/post хуки (`pretest`/`posttest`), `$npm_*`-аналоги переменных, параллельный запуск.

**`stringBufferSize`** — максимальный размер статического буфера, выделяемого компилятором на embedded, когда ring-buffer строка может покинуть scope (escape analysis). Компилятор оценивает верхнюю границу где возможно (литерал + литерал = точный размер); если оценить нельзя — использует `stringBufferSize`. Только для embedded (desktop использует ARC, проблем нет). См. [05-for-of-iteration.md](../05-control-flow/05-for-of-iteration.md).

**`"binaryMode": "small"`** — режим для сильно ограниченных embedded платформ (AVR Arduino: 32 КБ flash). Включает type erasure для generic pointer types:
- `Array<T>` где T — pointer/complex type → единая реализация через `void*` (одна копия кода для всех Array типов)
- Монорфизация только для примитивов (`Array<i32>`, `Array<u8>` — остаются отдельными)
- Enum string tables — не генерируются, `.toString()` возвращает номер
- Трейдофф: меньше кода → меньше flash; но нет type-safe runtime проверок для erased типов

**Borrow checker при `binaryMode: "small"`:** type erasure — это оптимизация кодогенерации, не языковая фича. Borrow checker работает на AST до кодогенерации — с полными типами. Безопасность гарантируется на этапе компиляции. "Нет runtime проверок" означает только что в C-output нет assert/cast проверок — не что borrow checker отключён.

## platformSettings

Проектные настройки, влияющие на кодогенерацию поверх платформенного профиля. Задаются в `tsc.package.json` верхнего уровня (не внутри `builds`).

```json
{
  "platformSettings": {
    "defaultAlignment": 16
  }
}
```

| Поле | Тип | Дефолт | Описание |
|------|-----|--------|----------|
| `defaultAlignment` | `number` (степень двойки) | платформенный дефолт | Глобальное выравнивание всех struct по умолчанию. Применяется ко всем структурам, у которых нет явного `@align(N)` или `@packed`. Полезно для SIMD-проектов (`defaultAlignment: 16` → все structs `__attribute__((aligned(16)))`). |

> **Отличие от `declare platform { ... }`**: `platformSettings.defaultAlignment` — решение разработчика проекта поверх платформенного умолчания. `declare platform` описывает возможности железа (независимые от решения разработчика). Например, `unaligned_access` — свойство CPU, а не выбор проекта; поэтому оно в `declare platform`, не в `platformSettings`.

## Platform Profile

Компилятор должен знать в compile-time: какие функции libc доступны, есть ли heap, сколько бит адрес — чтобы выдавать ошибки заранее, не на этапе линковки.

**Platform Profile** — это `.d.tsc` пакет с `"type": "platform"`, который декларирует возможности конкретной платформы:

- Какой toolchain использовать
- Есть ли heap, FPU
- Размер `usize`, stack
- Какие функции libc доступны

Компилятор использует профиль для **ранних ошибок** — до этапа линковки.

**Принцип: один профиль = одна платформа.**

### Источники профилей

| Источник | Когда использовать | Пример |
|----------|-------------------|--------|
| **Built-in** | Стандартные платформы | `desktop`, `avr`, `arm` |
| **Community пакет** | Ретро/экзотика | `@nes/platform`, `@spectrum/platform` |
| **Локальный** | Свой SoC, экзотика | `./profiles/my-platform.d.tsc` |

#### Built-in профили

Компилятор знает стандартные платформы:

| Target | usize | heap | fpu | unaligned_access | std/ |
|--------|-------|------|-----|-----------------|------|
| `desktop` | `u64` | ✅ | ✅ | `true` | полный |
| `arm` (Cortex-M0/M1) | `u32` | ✅/❌ | ❌ | `false` | без io/fs/net/threads |
| `arm` (Cortex-M4+) | `u32` | ✅/❌ | ✅/❌ | `true` | без io/fs/net/threads |
| `avr` | `u16` | ❌ | ❌ | `false` | math, libc partial |
| `wasm32` | `u32` | ✅ | ✅ | `true` | ограниченный |
| `dos` | `u32` | ✅ | ❌ | `true` | libc почти полный |

Для built-in профилей поле `profile` не нужно — достаточно `target`.

### Подключение к проекту

#### 1. Community профиль

Платформы ставятся группой `tsclang platform` — не обычным `install`:

```bash
tsclang platform install @nes/platform            # latest каталога
tsclang platform install @nes/platform@^0.4       # диапазон — старшая внутри него
tsclang platform install @nes/platform@0.4.0      # exact — пин
```

Установщик: резолвит версию по спеке против истории версий записи каталога (#280; semver: exact / `^` / `~` / `>=` / `*`, prerelease не матчится в диапазоны без prerelease — npm-правило), ставит пакет в `tsc_packages/@nes/platform/`, дописывает `dependencies`, **автоматически дописывает `builds`/`scripts` из пресетов** секции `platform` и обрабатывает тулчейны (семантика ниже). Тулчейн уже скачан изолированно — используется как есть (идемпотентность).

**dependencies — запрошенная спека, lock — резолвнутая exact** (npm-семантика): bare-установка записывает каре от резолвнутой версии (`^0.4.0` — у обновлений есть диапазон), явная спека — сама себя; `tsc.package.lock` хранит точную версию. Версия в каталоге может требовать минимальную версию CLI (`minCli`): требование новее текущего CLI — громкий отказ `requires tsclang >= …`, exit 1; в диапазоне несовместимые по minCli версии тихо пропускаются (резолвится старшая совместимая), bare/`*` не откатывается на старые — отказ громкий. Нет версии по спеке — громкий отказ со списком доступных.

**Тулчейны при установке** — решение по каждому `toolchains.<имя>` (#282: система не сканируется — PATH никогда не источник тулчейнов при установке):

- тулчейн уже скачан изолированно — используется как есть (идемпотентность);
- консент-файл `~/.tsclang/toolchain-consent.json`: `yes` — качать, `no` — печатная инструкция per-OS;
- нет консента: TTY (`TSC_TOOLCHAIN_INTERACTIVE=1` форсирует) — вопрос `[Y/n]` «скачать изолированную копию (~N MB)?», ответ запоминается на машину; не-TTY — печатная инструкция per-OS, ничего не качается и не запоминается;
- env `TSC_TOOLCHAINS=always` — качать без вопросов; `=never` — никогда не качать (инструкция); env перекрывает вопрос и файл;
- сборки под `os-arch` нет — инструкция per-OS (даже при согласии «да»); для `clang` на darwin-x64 апстрим LLVM не публикует сборки — инструкция ставит clang из Xcode Command Line Tools (`xcode-select --install`) или brew: единственное исключение с системной установкой, и то через официальный инсталлятор, а не молчаливый PATH-поиск;
- скачивание (`.tar.gz`, sha256 до распаковки, системный `tar`) провалилось — ошибка в stderr + инструкция, установка платформы считается успешной (тулчейн доставляем отдельно);
- `TSC_HOME` переопределяет корень `~` (тесты, CI-кэши): всё живёт в `$TSC_HOME/.tsclang/`.

**Имена (docker-модель):** официальный scope `@tsclang/*` пишется без префикса, чужой scope становится префиксом с двоеточием:

| Пакет | Билд | Скрипт | Папка |
|---|---|---|---|
| `@tsclang/spectrum` | `spectrum` | `spectrum:dev` | `build/spectrum/` |
| `@nes/platform` | `nes:platform` | `nes:platform:dev` | `build/nes-platform/` |

Двоеточие — единый разделитель в манифесте и командах; при материализации имени билда в путь/цель сборки `:` заменяется на `-` (ограничение NTFS). Явный `outDir` не переконвертируется.

Установленные записи **не перезаписываются**. Lock (`tsc.package.lock`) хранит для каждой записи, созданной платформой, sha256-снапшот (`packages.<имя>.platform.builds/.scripts`), плюс `resolved` (URL архива) и `integrity` (sha256 архива). Семантика при конфликте и обновлении:

- записи нет — дописать, снапшот в lock;
- запись есть, платформа её не создавала — **не трогать**: не-TTY — пропустить с notice, TTY (`TSC_PLATFORM_INTERACTIVE=1` форсирует) — подтвердить пропуск; явный отказ прерывает установку до записи манифеста;
- запись создана платформой и не менялась — обновить при изменении пресета, оставить как есть при совпадении (идемпотентность);
- запись создана платформой, но пользователь её правил — считать пользовательской: не трогать (notice), владение снять;
- имя исчезло из новой версии платформы — убрать, если запись не правилась; правленую оставить.

`tsclang platform remove <имя>` чистит только созданное платформой, по снапшотам из lock: hash совпал — запись удаляется из `builds`/`scripts`; hash не совпал (пользователь правил) — запись остаётся, warning в stderr, владение снимается; записи платформы в `dependencies`, каталог `tsc_packages/<имя>/` и запись в lock удаляются безусловно. Опустевшие maps (`builds`, `scripts`, `dependencies`) не остаются в манифесте. Платформа не установлена — честный `not installed`, exit 1; вопросов remove не задаёт (не-TTY безопасен).

`tsclang platform update [имя]` обновляет установленные платформы до более новых версий каталога (без имени — все установленные; список установленных берётся из манифестов `tsc_packages/`). **Обновление идёт в пределах спеки из `dependencies`** (#280): диапазон (`^0.4`) — до новейшей версии каталога ВНУТРИ него (мажор за границей диапазона не подтягивается); exact-версия — пин: не обновляется, notice `pinned to <версия> — exact spec in dependencies, not updated`; манифест без спеки (легаси / `*`) — до latest каталога. Перестановка идёт механикой install с владением из lock (семантика выше): новые пресеты дописываются, исчезнувшие свои убираются, правеные пользователем не трогаются; `dependencies` сохраняют спеку пользователя, lock получает резолвнутую точную версию. Тулчейны новой версии скачиваются в `~/.tsclang/platforms/<платформа>@<новая>/…` — **старые каталоги версий не удаляются**: сборки, запиненные на старую версию, продолжают воспроизводиться. Подтверждение: TTY — вопрос по каждому обновлению (отказ — skip, exit 0); не-TTY без `--yes` — только печать доступных обновлений, ничего не скачивается (CI-safe); `--yes` — применять без вопросов. Цель не новее установленной — `up to date` (даунгрейда нет); платформы нет в каталоге — notice при скане всех, exit 1 при явном имени; не установлена — exit 1; offline (`--offline`/`TSC_NO_NETWORK`) — громкий отказ exit 1 (write-операция).

#### 2. Локальный профиль

```json
{
  "builds": {
    "custom": {
      "arch": "z80",
      "toolchain": "z88dk",
      "profile": "./profiles/my-platform.d.tsc"
    }
  }
}
```

#### 3. Built-in профиль

```json
{
  "builds": {
    "avr": {
      "target": "avr",
      "mcu": "atmega328p",
      "toolchain": "avr-gcc"
    }
  }
}
```

`profile` не указан — компилятор использует built-in.

### Как используется при сборке

```
tsclang build nes
  │
  ├─ 1. Загрузить профиль (@nes/platform или ./profiles/...)
  │
  ├─ 2. Прочитать declare platform { heap, fpu, bits... }
  │
  ├─ 3. Проверить код проекта:
  │      - allocator: "static" → Map/Set/new без compile-time capacity → ошибка
  │      - allocator: "static" → Map/Set с compile-time N → BSS (✅)
  │      - Arc<T> / Weak<T> при allocator: "static" → ошибка (ARC требует heap)
  │      - fpu: false → f32/f64 операции → предупреждение (software float)
  │      - импорт недекларированного std/libc → ошибка
  │
  ├─ 4. Сгенерировать CMakeLists.txt:
  │      - set(CMAKE_C_COMPILER cc65)
  │      - set(CMAKE_TOOLCHAIN_FILE .../toolchain.cmake)
  │
  └─ 5. CMake + cc65 → бинарник
```

### Три слоя платформенного профиля

Платформенный профиль отвечает на три разных вопроса:

| Слой | Что делает | Как выражен |
|------|-----------|-------------|
| **Типы** | Что можно вызвать, какие параметры | `.d.tsc` файлы (`declare module`, `declare platform`) |
| **Сборка** | Какой компилятор, какие флаги, какие пути | `toolchain.cmake` |
| **Реализация** | Реальный C-код с регистрами, MMIO, SDK | `include/std/hal.h` и др. |

Все три слоя независимы и могут находиться в разных местах — но вместе они описывают платформу полностью.

**Как три слоя работают вместе (пример AVR):**

```
import { GPIO } from "std/hal"        // TSClang видит declare module "std/hal" → проверяет типы
GPIO.write(13, true)
       ↓  codegen
#include "std/hal.h"                  // всегда один и тот же include
tsc_gpio_write(13, true)
       ↓  avr-gcc + include path
platforms/avr/std/hal.h               // находит платформенный header первым
    PORTB |= (1 << 5);                // реальные регистры
```

Слой типов (`declare module`) и слой реализации (`include/std/hal.h`) — это две стороны одной монеты. Codegen всегда эмитирует одно и то же имя функции (`tsc_gpio_write`) и один и тот же `#include`. Платформа подменяет реализацию через include path, не через codegen.

**Почему не `#ifdef __AVR_ARCH__` в одном файле:** это бы смешало все платформы в одном месте, сделало файл нечитаемым, и потребовало бы изменений при добавлении новой платформы. Platform directories — стандартный подход avr-libc, CMSIS (ARM), ESP-IDF.

### Структура платформенного профиля

```
@nes/platform/
  tsc.package.json
  index.d.tsc
  toolchain.cmake      ← для нестандартных компиляторов (cc65, z88dk)
  include/             ← C-реализация stdlib для этой платформы
    std/
      hal.h            ← переопределяет src/runtime/std/hal.h
```

Для known targets (avr, arm) `include/` лежит в самом TSClang-рантайме:

```
src/runtime/
  std/                 ← desktop stubs (fallback)
    hal.h, hal_types.h
    avr.h, avr_types.h
  platforms/
    avr/
      std/
        hal.h          ← реальный AVR: DDRx/PORTx, TWI, SPI, USART0
        avr.h          ← реальный AVR: <avr/io.h>, <util/delay.h>, ...
    arm/
      std/
        hal.h          ← ARM CMSIS вызовы
    esp32/
      std/
        hal.h          ← ESP-IDF: gpio_set_direction, i2c_master_*, ...
```

`toolchain.cmake` добавляет `include/` **перед** рантаймом:

```cmake
# platforms/avr — найдётся раньше, чем src/runtime/std/
include_directories(BEFORE "${TSCLANG_RUNTIME}/platforms/avr")
# Для community-пакетов:
# include_directories(BEFORE "${PACKAGE_DIR}/include")
```

Можно разбить declarations внутри профиля `index.d.tsc` по отдельным файлам:

```
@nes/platform/
  tsc.package.json
  index.d.tsc          # import "./platform"; import "./libc";
  platform.d.tsc       # declare platform { heap, fpu, bits... }
  libc.d.tsc           # declare module "std/libc" { memcpy, memset... }
  ppu.d.tsc            # declare функции для PPU
  include/             # C-реализации (hal, ppu, apu, ...)
    std/
      hal.h
    nes/
      ppu.h
```

```typescript
// index.d.tsc
import "./platform.d.tsc";
import "./libc.d.tsc";
import "./ppu.d.tsc";
```

Используется **side-effect import** — загружает декларации в контекст компиляции без экспорта. Подробнее см. TSCLIB.md → "Импорты в .d.tsc файлах".

Компилятор собирает все `.d.tsc` в папке пакета.

### Три источника профилей

| Источник | Когда |
|----------|-------|
| Встроенный профиль (`src/profiles/*.json`) | `--platform avr`, `--platform nes`, и т.д. |
| Community пакет (`tsc_packages/`) | `--platform @nes/platform` или `builds.*.profile` в `tsc.package.json` |
| Локальный `.d.tsc` | любая экзотика, собственные SoC |

Актуальная спецификация полей и значений — см. **[13-platform-capabilities.md](13-platform-capabilities.md)**.

**Встроенные профили** (в `src/profiles/`):

| Профиль | allocator | async | fpu | bits | usize |
|---------|-----------|-------|-----|------|-------|
| `desktop` | heap | libuv | true | 64 | u64 |
| `avr` | static | none | false | 8 | u16 |
| `avr-heap` | heap | state_machine | false | 8 | u16 |
| `avr-coop` | static | state_machine | false | 8 | u16 |
| `arm` | heap | state_machine | false | 32 | u32 |
| `nes` | static | none | false | 8 | u16 |
| `spectrum` | static | none | false | 8 | u16 |
| `genesis` | static | none | false | 32 | u32 |
| `ps2` | heap | none | true | 32 | u32 |
| `dos` | heap | none | true | 32 | u32 |
| `wasm` | heap | none | true | 32 | u32 |
| `wasm32` | heap | libuv | true | 32 | u32 |

**Поля конфигурации таргета:**

| Поле | Что это | Куда идёт |
|------|---------|-----------|
| `arch` | CPU-архитектура (`avr`, `arm`, `6502`, `x86-64`, `z80`, `m68k`) | флаги компилятора в CMakeLists.txt + ширина `usize` |
| `mcu` | конкретный чип (`atmega328p`, `stm32f4`) | флаг `-mmcu=atmega328p` в avr-gcc + выбор встроенного профиля |
| `toolchain` | какой C-компилятор использовать (`avr-gcc`, `cc65`, `arm-none-eabi-gcc`) | `CMAKE_C_COMPILER` в CMakeLists.txt |
| `profile` | платформенный профиль (если таргет не известен компилятору) | источник `declare platform {}` |

**TSClang не компилирует в машинный код.** Он генерирует C99 + `CMakeLists.txt`, а CMake + реальный C-компилятор делают остальное. Разделение ответственности:

```
TSClang:               семантика — heap? usize? stack limit? доступные libc функции?
                       → ошибки компилятора до сборки
                       → генерирует архитектурно-нейтральный C99 + CMakeLists.txt

CMake + toolchain:     реально компилируют под платформу
```

**Откуда TSClang знает что делать:**

Профиль загружается из `src/profiles/<name>.json` (встроенные) или из `declare platform` в profile-пакете. См. **[13-platform-capabilities.md](13-platform-capabilities.md)**.

Для MCU-specific настроек (stack size, ram size) — профиль содержит базовые значения, которые можно переопределить в `tsc.package.json` через `builds.*`:

**`async_stack`** — максимальный суммарный размер async state machine chain по глубочайшему пути вызовов. Компилятор ошибится если worst-case превышает лимит (см. `--report-stack` в [10-async.md](../10-async/10-async.md)).

Обоснование дефолтов:

| MCU | RAM | `async_stack` | Доля RAM | Обоснование |
|-----|-----|--------------|----------|-------------|
| ATmega328p | 2 KB | 256 B | 12.5% | Оставляет место для hardware stack (~256B) и глобальных переменных |
| ATmega2560 | 8 KB | 512 B | 6.25% | Больше RAM — можно глубже, но embedded код обычно плоский |
| Cortex-M0 | 8–32 KB | 1024 B | ~5% | Типичная глубина async chain на bare-metal ARM |
| Cortex-M4 | 64–256 KB | 4096 B | ~2% | Достаточно для сложных async пайплайнов |
| x86-64 | GBs | unlimited | — | Ограничений нет |

Переопределить в platform profile: `declare platform { async_stack: 512 }`. `async_stack: 0` отключает проверку (не рекомендуется).

Если профиль не указан и нет `--platform` → используется desktop default. CLI: `tsclang build input.tsc --platform nes`.

**Что генерируется в CMakeLists.txt:**

```cmake
# build/nes/CMakeLists.txt — сгенерировано tsclang
set(CMAKE_C_COMPILER cc65)
set(CMAKE_SYSTEM_NAME Generic)
set(CMAKE_SYSTEM_PROCESSOR 6502)
add_compile_options(-t nes)    # cc65 platform target flag
add_executable(mygame ${SOURCES})
```

**Резолюция toolchain:**

TSClang не вызывает компилятор напрямую — он записывает нужный компилятор в `CMakeLists.txt`, CMake его находит и запускает. Какой компилятор использовать — определяется в три шага:

```
toolchain поле в конфиге
    ↓ нет?
declare platform { toolchain } в profile
    ↓ нет?
дефолт по arch из внутренней таблицы:
    x86-64  → clang (desktop — LLVM/Clang; резолв — изолированный кеш
              платформы, PATH только по явному пину, #282)
    arm     → arm-none-eabi-gcc
    avr     → avr-gcc
    wasm32  → clang (wasm target)
    другой  → ошибка: "specify toolchain or profile"
```

Поле `toolchain` принимает имя или путь — то же соглашение что у импортов:

| Значение | Поведение |
|----------|-----------|
| `"avr-gcc"` | пин имени — кеш платформы (новейшая установленная), затем PATH: пин и есть явное разрешение PATH (#282) |
| `"avr-gcc@12.1"` | pinned версия — ищет в `~/.tsclang/platforms/<платформа>@<в>/<тулчейн>@<в>/bin/` (кеш платформы), затем PATH с проверкой версии |
| `"/opt/avr/bin/avr-gcc"` | абсолютный путь — используется напрямую |
| `"./tools/cc65/bin/cl65"` | путь относительно корня проекта (vendored toolchain) |

**Pinned toolchain** (`name@version`) — гарантирует воспроизводимость на CI. Пин живёт прямо в build-пресете, отдельной секции манифеста для него нет:

```json
{
  "builds": {
    "avr": {
      "target": "avr",
      "mcu": "atmega328p",
      "toolchain": "avr-gcc@12.1"
    }
  }
}
```

Логика поиска для `avr-gcc@12.1` (кеш сканируется по всем установленным платформам):
1. `~/.tsclang/platforms/<платформа>@<версия>/avr-gcc@12.1/bin/avr-gcc` — кеш платформы (скачивается при `tsclang platform install`). Без пина версии берётся новейшая установленная. Бандл — это набор инструментов в одном `bin/` (`avr-gcc` доставляет `avr-objcopy`, `avr-as`, …): инструмент без своего бандла резолвится в новейший бандл, чей `bin/` содержит его бинарь (`avr-objcopy` → `avr-gcc@<v>/bin/avr-objcopy`, версия = версия бандла); собственный бандл инструмента (`avr-objcopy@<v>`) выигрывает у содержащего
2. `avr-gcc` в PATH с проверкой версии (`avr-gcc --version`): пин `12.1` совпадает с `12.1.0`, но не с `12.10.0` (граница сегмента, не подстрока)
3. Ошибка с подсказкой:

```
error: toolchain 'avr-gcc@12.1' not found
hint: tsclang platform install <platform>  (the toolchain ships with the platform package)
```

Изолированный тулчейн спавнится по абсолютному пути с prepended bin-dir в PATH (драйверы вызывают свои ассемблеры/линкеры по имени: `avr-gcc` → `avr-as`). В `--emit cmake` в `set(CMAKE_C_COMPILER ...)` всегда подставляется заявленный компилятор (posix-слэши) — CMakeLists честно называет тулчейн и не наследует то, что найдёт системный cmake; пин без кеша и без совпавшей версии PATH — ошибка с тем же хинтом.

**Голый tsclang — транслятор, не компилятор (#282).** Компилирующие `emit` (`binary`/`exec`/`so`/`hex`/`flash`/`wasm`) без пина `builds.<n>.toolchain` знают про тулчейн ровно одно: изолированный кеш платформы. Профильная capability `toolchain` (встроенная или из пакета платформы) задаёт ИМЯ, но не разрешает PATH — она не рукописная. PATH не найден в кеше — громкий отказ с инструкцией install-or-pin, а не тихая сборка тем, что подвернулось в системе:

```
ConfigError: --emit hex requires a toolchain 'avr-gcc' — none is configured
hint: tsclang platform install @tsclang/avr  (toolchains ship with the platform package)
hint: or pin one explicitly: builds.<n>.toolchain = "avr-gcc"
```

Явный пин имени без версии, которого нет ни в кеше, ни в PATH — ConfigError с per-OS подсказкой:

```
ConfigError: --emit hex/flash requires avr-gcc in PATH
install avr-gcc manually: MSYS2 (https://www.msys2.org) or the vendor installer; re-run with TSC_TOOLCHAINS=always to download an isolated copy   (Windows)
```

**Экзотические компиляторы и CMake toolchain files:**

`gcc`, `clang`, `avr-gcc`, `arm-none-eabi-gcc` — CMake знает их из коробки.
`cc65`, `z88dk`, `djgpp` — нестандартные, требуют CMake toolchain file (`.cmake`).

Platform profile package включает его в себя:

```
@nes/platform/
  index.d.tsc       ← declare platform { ... }
  toolchain.cmake   ← CMake toolchain file для cc65
```

```typescript
// @nes/platform/index.d.tsc
declare platform {
    toolchain: "cc65"
    toolchainFile: "toolchain.cmake"  // без ./ → путь внутри пакета профиля
    include: "include"                // C-реализации: include/std/hal.h, include/nes/ppu.h, ...
    allocator: "static"               // Map/Set/Array с compile-time N → BSS
    async: "state_machine"
    ...
}
```

TSClang видит поля и добавляет в CMakeLists.txt:
```cmake
set(CMAKE_TOOLCHAIN_FILE ".../tsc_packages/@nes/platform/toolchain.cmake")
include_directories(BEFORE ".../tsc_packages/@nes/platform/include")
```

**Соглашение путей — одинаково для `toolchainFile` и `include`:**

`./` = локальный путь относительно корня проекта, без `./` = путь внутри пакета.

| Поле | Значение | Откуда |
|------|----------|--------|
| `toolchainFile` | `"toolchain.cmake"` | внутри profile-пакета |
| `toolchainFile` | `"./my-toolchain.cmake"` | локальный путь проекта |
| `include` | `"include"` | внутри profile-пакета |
| `include` | `"./platform/include"` | локальный путь проекта |

**Конфигурация:**

```json
// известный MCU — профиль не нужен, компилятор знает его сам:
{
  "target": "avr",
  "mcu": "atmega328p",
  "toolchain": "avr-gcc"
}

// нестандартная/ретро платформа — профиль знает свой toolchainFile:
{
  "arch": "6502",
  "toolchain": "cc65",
  "profile": "@nes/platform"
}

// совсем экзотика — полностью ручная конфигурация:
{
  "arch": "z80",
  "toolchain": "z88dk",
  "toolchainFile": "./z88dk-toolchain.cmake",
  "profile": "@spectrum/platform"
}
```

**Структура платформенного профиля:**

```typescript
// @nes/platform/index.d.tsc

// 1. Capabilities + build config
declare platform {
    toolchain: "cc65"
    toolchainFile: "toolchain.cmake"  // CMakeLists.txt ← CMAKE_TOOLCHAIN_FILE
    include: "include"                // CMakeLists.txt ← include_directories(BEFORE ...)
                                      //   include/std/hal.h переопределяет desktop stub

    allocator: "static"  // нет malloc/free → new без compile-time capacity → ошибка
                         // new X(N) с compile-time N → статический BSS
                         // Arc<T> → ошибка (ARC требует malloc)
    async: "state_machine"  // кооперативный poll loop, без heap
    fpu: false           // нет FPU → f32/f64 через software float → предупреждение
    bits: 8
    usize: "u16"         // 6502 адресует 64 KB
    stack_size: 256      // байт (6502 stack page) → компилятор считает worst-case stack, рекурсия → error
    ram_size: 2048       // 2 KB WRAM (без банкинга)
}

// 2. Типы std/hal для этой платформы (слой типов ↔ слой реализации include/std/hal.h)
declare module "std/hal" {
    namespace GPIO {
        function write(pin: u8, val: boolean): void   // → tsc_gpio_write → NES mapper register
        function read(pin: u8): boolean
    }
}

// 3. Декларируем subset std/libc — только что cc65 реально предоставляет
declare module "std/libc" {
    function memcpy(dest: Mut<u8[]>, src: Ref<u8[]>, n: usize): void
    function memset(dest: Mut<u8[]>, c: u8, n: usize): void
    function memcmp(a: Ref<u8[]>, b: Ref<u8[]>, n: usize): i8
    function strlen(s: Ref<string>): usize
    // malloc — не декларируется: компилятор выдаст ошибку при попытке импорта
    // printf — не декларируется: cc65 имеет cprintf, не printf
}
```

Переопределение `std/libc` через `declare module` реиспользует уже существующий механизм declaration merging.

### Поля declare platform

> **Актуальная спецификация полей `declare platform`** — в [13-platform-capabilities.md](13-platform-capabilities.md). Ниже — исторический контекст и примеры.

Поле `declare platform` описывает возможности целевой платформы. С профилем обязательны поля `allocator` и `async`. Полный список полей, типы, допустимые значения и описания — см. **[13-platform-capabilities.md](13-platform-capabilities.md) → "Референс полей"**.

#### Основные изменения (см. [13-platform-capabilities.md](13-platform-capabilities.md)):

| Было | Стало |
|------|-------|
| `async: "libuv" \| "cooperative" \| "none"` | `async: "libuv" \| "state_machine" \| "none"` |
| `allocator: "heap" \| "static" \| "pool" \| "none"` | `allocator: "heap" \| "static"` |
| `address_bits: u8` | `usize: "u8" \| "u16" \| "u32" \| "u64"` |
| `no_recursion: boolean` | удалён (автоматическая проверка `stack_size`) |
| `heap: boolean` | удалён (дублировал `allocator`) |

#### Примеры

```typescript
// target: @nes/platform (allocator: "static", async: "none")

const map = new Map<string, i32>()
// ❌ ошибка: Map без compile-time capacity; платформа: allocator: "static"

const map = new Map<u8, i32>(64)   // ✅ — 64 слота в BSS
const arr = new Array<Sprite>(32)  // ✅ — 32 элемента в BSS

import { malloc } from "std/libc"
// ❌ ошибка: malloc не задекларирован в профиле платформы

import { memcpy } from "std/libc"   // ✅
import { sin } from "std/math"      // ✅ — std/math не требует heap
```

### Возможности на heap-free платформах

> **`allocator: "static"` — это не "нет классов и структур данных". Это "нет динамической аллокации во время выполнения". Все возможности языка доступны через статическую аллокацию с compile-time размерами.**

#### Классы и интерфейсы — всегда работают

Классы → C structs. Интерфейсы с методами → struct с vtable (таблица function pointer-ов). Никакого heap не требуется.

```typescript
// Работает на ZX Spectrum, NES, Arduino Uno, DOS — везде

class Brush {
    size: u8
    color: u8
    constructor(size: u8, color: u8) {
        this.size = size
        this.color = color
    }
    mut draw(x: u8, y: u8): void {
        // рисует пиксель с учётом размера кисти
    }
}

interface Tool {
    activate(): void
    mut handleKey(key: u8): void
}

class PenTool implements Tool {
    brush: Brush
    // ...
    activate(): void { /* ... */ }
    mut handleKey(key: u8): void { /* ... */ }
}
```

```c
/* C-output — никакого malloc */
typedef struct { uint8_t size; uint8_t color; } Brush;
typedef struct { void (*activate)(void*); void (*handleKey)(void*, uint8_t); } Tool_vtable;
typedef struct { void* self; const Tool_vtable* vtable; } Tool;
typedef struct { Brush brush; } PenTool;
static const Tool_vtable _PenTool_vtable = { PenTool_activate, PenTool_handleKey };
```

#### Массивы — стек и BSS

```typescript
// Стек — живёт в текущей функции
const frame: u8[6144] = [0, ...]   // ZX Spectrum экран 192×32 байт атрибутов

// BSS — живёт всё время программы (@static)
@static const sprites: Sprite[128] = [...]      // статический спрайтовый буфер
@static let soundBuf: u8[2048] = [0, ...]       // звуковой буфер для DOS-проигрывателя
@static const tasks: TaskBlock[8] = [...]       // таблица задач микро-ОС
```

```c
/* C-output */
static Sprite sprites_data[128];
static Array_Sprite sprites = { sprites_data, 0, 128 };

static uint8_t soundBuf_data[2048];
static Array_u8 soundBuf = { soundBuf_data, 0, 2048 };
```

Рост `@static`-массива запрещён (#422): `push` / `unshift` / `splice` с вставкой / `resize` / `reallocate` и идиома `a[a.length] = v` зовут `realloc` на BSS-указателе — это UB, поэтому `error[E426]` на этапе компиляции. Запись по индексу (`buf[i] = v` в пределах `length`), `fill`, `sort`, `reverse` — легальны. Ёмкость выделяется заранее (`new Array<T>(N)`), заполнение — индексами или fill-forward. Индексная запись идёт через `tsc_array_set_checked_<T>(&buf, ...)` — приёмник обязан быть настоящим `Array_T` (типизированная эмиссия `static Array_T`, не анонимный struct — layout совпадает, но pointer type другой; #440), fill-forward растит `length` в пределах `capacity`.

#### Map и Set — статическая хеш-таблица

```typescript
// allocator: "static" — capacity обязателен
@static const hotkeys = new Map<u8, Action>(32)      // 32 слота в BSS
@static const visited = new Set<u16>(256)            // 256 слотов для tile-координат
```

```c
/* C-output — struct-of-arrays, всё в BSS; операции tsc_staticmap_<op>_<K>_<V>
   генерируются в .c per-specialization (linear scan, #363) */
typedef struct {
    uint8_t keys[32]; Action values[32]; bool used[32];
    size_t capacity; size_t count;
} StaticMap_u8_Action;
static StaticMap_u8_Action hotkeys = {.capacity = 32};

typedef struct { uint16_t key; bool occupied; } _visited_Entry;
static _visited_Entry _visited_data[256];
static Set_u16 visited = { _visited_data, 256, 0 };
```

#### Async/Await — state machine без heap

State machine — это C struct. Struct может жить на стеке или в BSS. На embedded компилятор выбирает static allocation:

```typescript
// async: "state_machine" — Arduino / bare-metal

@static async function blink(): Promise<void> {
    while (true) {
        GPIO.write(13, true)   // встроенный LED Uno
        await sleep(500)
        GPIO.write(13, false)
        await sleep(500)
    }
}

@static async function readSensor(): Promise<void> {
    while (true) {
        const val = ADC.read(0)
        UART.write(val as u8)
        await sleep(100)
    }
}

async function main(): Promise<void> {
    blink()        // запустить задачу
    readSensor()   // запустить задачу
    // планировщик сам переключает между задачами
}
```

```c
/* C-output — кооперативный планировщик, никакого heap */
typedef struct { uint8_t _state; uint32_t _timer; } _BlinkState;
typedef struct { uint8_t _state; uint32_t _timer; } _ReadSensorState;

static _BlinkState  _blink_instance;
static _ReadSensorState _readSensor_instance;

/* планировщик — round-robin poll loop */
typedef void (*TaskFn)(void*);
static TaskFn _tasks[8];
static void*  _task_ctx[8];
static uint8_t _task_count = 0;

void tsc_scheduler_tick(void) {
    for (uint8_t i = 0; i < _task_count; i++) {
        _tasks[i](_task_ctx[i]);
    }
}

int main(void) {
    blink_start(&_blink_instance);
    readSensor_start(&_readSensor_instance);
    while (1) { tsc_scheduler_tick(); }
}
```

#### Генераторы — state machine на стеке

```typescript
// Генераторы — это state machine. Никакого heap.

function* range(start: i32, end: i32): Generator<i32> {
    for (let i = start; i < end; i++) {
        yield i
    }
}

// Использование — struct на стеке, не на heap
for (const x of range(0, 10)) {
    console.log(x)
}
```

```c
/* C-output */
typedef struct { int32_t i; int32_t end; uint8_t _state; } _RangeGen;

static bool range_next(_RangeGen* g, int32_t* out) {
    switch (g->_state) {
    case 0: g->_state = 1; /* fall through */
    case 1:
        if (g->i >= g->end) return false;
        *out = g->i++;
        return true;
    }
    return false;
}

/* for (const x of range(0, 10)) → */
{
    _RangeGen _gen = { .i = 0, .end = 10, ._state = 0 };  /* стек! */
    int32_t x;
    while (range_next(&_gen, &x)) {
        printf("%d\n", x);
    }
}
```

Явный вызов `gen.next()` / `gen.value` вместо `for...of` — для случаев когда нужен контроль над итерацией:

```typescript
function* counter(max: i32): Generator<i32> {
    for (let i = 0; i < max; i++) {
        yield i
    }
}

const gen = counter(10)
while (gen.next()) {
    console.log(gen.value)
}
```

```c
typedef struct {
    int32_t state;
    int32_t i;
    int32_t max;
    int32_t value;
} counter_gen;

bool counter_next(counter_gen* g) {
    switch (g->state) {
        case 0:
            g->i = 0;
            // fallthrough
        case 1:
            if (g->i >= g->max) {
                g->state = 0xFF;
                return false;
            }
            g->value = g->i;
            g->i++;
            g->state = 1;
            return true;
        case 0xFF:
            return false;
    }
}

// Использование
counter_gen gen = {0, 0, 10, 0};
while (counter_next(&gen)) {
    printf("%d\n", gen.value);
}
```

**Размер:** `sizeof(counter_gen)` = 16 байт. На стеке или `@static`.

#### Классы без heap: `@struct` и `@pool(N)`

> **Полная спецификация:** см. [07-classes-ownership.md](../07-classes/07-classes-ownership.md) — секции `@struct`, `@pool(N)`, `@heap`, Allocation Strategy.

Краткая сводка:

- **`@struct`** — value-тип на стеке, без vtable, синтаксис `Point(10, 20)` (без `new`)
- **`@pool(N)`** — статический пул в BSS, `new` берёт слот; работает на всех платформах; pool-full → exception
- **`@heap`** (future) — heap-аллокация для рекурсивных типов; только `allocator: "heap"`
- **Default class** — value-тип на стеке, `new Point()` → `Point p = Point_new(args)`

Подробное описание, C-вывод, move semantics, ограничения и примеры — в `07-classes-ownership.md`.

---

#### Реальные примеры

**Графический редактор для ZX Spectrum:**

```typescript
// tsc.package.json: { "builds": { "spectrum": { "arch": "z80", "profile": "@spectrum/platform" } } }
// declare platform { allocator: "static", async: "none", ram_size: 49152, ... }

import { screen, attr } from "@spectrum/ula"
import { KeyEvent, KeyCode } from "std/keys"

class Canvas {
    @static readonly pixels: u8[6144]  // 192×256 пикселей
    @static readonly attrs: u8[768]    // 24×32 атрибутов цвета

    mut clear(): void {
        this.pixels.fill(0)
        this.attrs.fill(0x38)  // white on black
    }

    mut drawPixel(x: u8, y: u8, ink: u8): void {
        const byte = (y >> 3) * 32 + (x >> 3) as usize
        const bit  = 7 - (x & 7) as u8
        this.pixels[byte] = (this.pixels[byte] | (1 << bit)) as u8
        screen.update(this.pixels, this.attrs)
    }
}

@static const tools = new Map<u16, Tool>(8)   // ≤8 инструментов, стек-таблица (ключ — HID-код)
@static let canvas = new Canvas()

// Ввод на retro/embedded — паттерн #330: драйвер клавиатуры наполняет
// Channel<KeyEvent> из прерывания (транспортов keyboard.* здесь нет, E300)
const keys = new Channel<KeyEvent>(8)

function main(): void {
    canvas.clear()
    tools.set(KeyCode.KeyQ, new PenTool(canvas))
    tools.set(KeyCode.KeyW, new FillTool(canvas))

    while (true) {
        const ev = keys.tryReceive()
        if (ev != null) {
            const tool = tools.get(ev.code)
            if (tool != null) tool.activate()
        }
    }
}
```

**Микро-ОС для Arduino Uno (2 KB RAM):**

```typescript
// declare platform { allocator: "static", async: "state_machine",
//                   ram_size: 2048, stack_size: 512 }

class Process {
    readonly name: string
    priority: u8
    mut run(): void { /* переопределяется в наследнике */ }
}

@static const scheduler = new Array<Process>(8)  // максимум 8 процессов

@static async function ledBlink(): Promise<void> {
    while (true) {
        GPIO.write(13, true)
        await sleep(500)
        GPIO.write(13, false)
        await sleep(500)
    }
}

@static async function serialMonitor(): Promise<void> {
    while (true) {
        if (UART.available()) {
            const b = UART.read()        // opt_u8: null — байта нет
            if (b != null) UART.write(b) // echo
        }
        await sleep(1)  // yield
    }
}
```

**Эмулятор NES на ESP32:**

```typescript
// ESP32: allocator: "heap", async: "state_machine", ram_size: 524288
// Heap есть, но структуры всё равно фиксированные — NES имеет фиксированные размеры

class CPU6502 {
    a: u8; x: u8; y: u8; sp: u8; pc: u16; flags: u8
    @static readonly ram: u8[2048]       // внутренняя RAM NES (2 KB)
    mut step(): u8 { /* execute one instruction */ }
}

class PPU {
    @static readonly vram: u8[2048]      // video RAM
    @static readonly oam: u8[256]        // Object Attribute Memory (64 спрайта × 4 байта)
    @static readonly palette: u8[32]     // палитра
    mut tick(cycles: u8): void { /* рендер */ }
}

@static let cpu = new CPU6502()
@static let ppu = new PPU()

async function main(): Promise<void> {
    cpu.reset()
    ppu.reset()
    while (true) {
        const cycles = cpu.step()
        ppu.tick(cycles)
        if (ppu.frameReady) {
            await screen.flush(ppu.framebuffer)
        }
    }
}
```

**Платформо-специфичные API** — отдельные `.d.tsc`-пакеты, TSClang про них ничего не знает:

```typescript
import { PPU, OAM, nametable } from "@nes/ppu"      // NES графика
import { APU, pulse } from "@nes/apu"               // NES звук
import { joypad } from "@nes/input"                 // геймпад

import { screen, attr, border } from "@spectrum/ula" // ZX Spectrum дисплей
import { VDP, CRAM } from "@sega/vdp"               // Sega Genesis видео
import { intdos } from "@dos/int21h"                // MS-DOS системные вызовы
```

**Таблица известных платформ:**

| Платформа | Профиль | Heap | usize | std/ |
|-----------|---------|------|-------|------|
| x86-64 Linux/macOS/Windows | built-in | ✅ | `u64` | полный |
| ARM Cortex-M4 | built-in | ✅/❌ | `u32` | без io/fs/net/threads |
| AVR ATmega328p | built-in | ❌ | `u16` | math, libc partial |
| MS-DOS (djgpp) | built-in | ✅ | `u32` | libc почти полный |
| NES (6502/cc65) | `@nes/platform` | ❌ | `u16` | math, libc minimal |
| ZX Spectrum (Z80/z88dk) | `@spectrum/platform` | ❌ | `u16` | libc minimal |
| Sega Genesis (68k) | `@sega/platform` | ❌ | `u32` | math, libc |
| Любая экзотика | локальный `.d.tsc` | конфиг | конфиг | конфиг |

> Компилятор не знает про конкретные платформы — он знает про capabilities. Arduino = AVR + `@arduino/platform`. Raspberry Pi Pico = ARM Cortex-M0+ + `@rpi-pico/platform`. Любой новый таргет = новый профиль-пакет.

## Полная таблица платформ

Все стандартные платформы с архитектурой, toolchain и форматом вывода.

### Desktop & General

| Платформа | Описание | Fallback | LLVM/GCC Triple | Выходной файл | Toolchain | Флаги |
|-----------|----------|----------|-----------------|---------------|-----------|-------|
| `desktop` | Универсальный x86-64 | — | x86_64-unknown-none | — | gcc, clang | |
| `linux` | Linux x86-64 | `desktop` | x86_64-unknown-linux-gnu | .elf | gcc | -fPIC, -O2 |
| `macos` | macOS Intel/Apple Silicon | `desktop` | x86_64-apple-darwin / aarch64-apple-darwin | .macho | clang (Xcode) | -arch arm64 |
| `windows` | Windows x86-64 | `desktop` | x86_64-pc-windows-msvc | .exe | msvc, mingw | -static, -mwindows |
| `arm64` | ARM64 Desktop/Server | `desktop` | aarch64-unknown-linux-gnu | — | gcc, clang | -march=armv8-a |
| `riscv64` | RISC-V 64-bit | `desktop` | riscv64-unknown-linux-gnu | — | riscv64-unknown-elf-gcc | -march=rv64gc |

### Mobile & Portable

| Платформа | Описание | Fallback | LLVM/GCC Triple | Выходной файл | Toolchain | Флаги |
|-----------|----------|----------|-----------------|---------------|-----------|-------|
| `android` | Google Android (bionic, API 28+) | — | aarch64-linux-android28 | binary (PIE) / .so | ndk-clang (изолированный NDK-бандл), libuv (async, #287) | --target=aarch64-linux-android28, -fPIE -pie, -lm |
| `ios` | Apple iOS (darwin; SDK сим/девайс через xcrun) | — | arm64-apple-ios16.0[-simulator] | binary (PIE) | clang через `xcrun` (macOS-only), libuv (async, #287) | --sdk iphonesimulator/iphoneos, --target=arm64-apple-ios16.0, -fPIE -pie |

### Web & Runtime

| Платформа | Описание | Fallback | LLVM/GCC Triple | Выходной файл | Toolchain | Флаги |
|-----------|----------|----------|-----------------|---------------|-----------|-------|
| `wasm` | WebAssembly bare (минимальный runtime) | — | wasm32-unknown-unknown | .wasm | emscripten | -s WASM=1, -s STANDALONE_WASM=1, -DTSC_WASM, --js-library runtime_wasm_lib.js |
| `wasm32` | WebAssembly + полный emscripten POSIX | — | wasm32-unknown-unknown | .wasm / .html | emscripten | -s WASM=1, --no-entry |
| `wasi` | WebAssembly System Interface | `wasm32` | wasm32-wasi | .wasm | wasi-sdk | --target=wasm32-wasi |

#### `wasm` — bare режим

Минимальный runtime (`runtime_wasm.h`) без POSIX. Для встраивания TSClang-кода как библиотеки в JS-приложение.

**Компиляция:** `tsclang build input.tsc --target wasm --emit wasm`

**Особенности runtime:**
- `console.log` → JS import `env.log(ptr, len)`
- `throw` → wasm trap (`__builtin_trap()`)
- `new Random(seed)` → xorshift64 PRNG, seed через JS import `env.random_seed()`
- `console.time` / `console.timeEnd` → JS import `env.time_now()` (обёртка над `performance.now()`)
- `printf` → перенаправлен в `env.log` через `snprintf`

**JS-хост должен предоставить import-функции:**

| Import | Сигнатура | Описание |
|--------|-----------|----------|
| `env.log` | `(ptr: number, len: number) => void` | Вывод строки в консоль |
| `env.random_seed` | `() => number` | Возвращает seed для PRNG (из `Math.random()`) |
| `env.time_now` | `() => number` | Возвращает время в ms (из `performance.now()`) |

При `--emit wasm` реализация `env.log` для сгенерированного JS-глю линкуется автоматически (`runtime_wasm_lib.js` через `--js-library` — UTF-8 декодирование и `console.log`). Хост, встраивающий голый `.wasm` без сгенерированного глю, предоставляет import-функции сам.

**Ограничения компилятора** (compile-time ошибки):

| Конструкция | Ошибка |
|-------------|--------|
| `async function` | Нет event loop |
| `import { ... } from "std/fs"` | Нет файловой системы |
| `import { ... } from "std/net"` | Нет сети |
| `import { ... } from "std/ws"` | Нет WebSocket |
| `import { ... } from "std/io"` | Нет stdio |
| `import { ... } from "std/hal"` | Не железо |
| `console.trace()` | Нет stack trace |

#### `wasm32` — полный emscripten

Для компилятора `wasm32` = `desktop`. Никаких ограничений на уровне компилятора. Разница только на этапе C-компиляции: `emcc` вместо `gcc`, полный emscripten POSIX runtime.

**Компиляция:** `tsclang build input.tsc --target wasm32 --emit wasm`

**Доступно:** async (libuv через emscripten), stdio, файловая система (MEMFS/NODEFS), потоки (pthreads через Web Workers), сеть (WebSocket/HTTP fetch).

#### `android` — NDK-кросс-компиляция (#283)

Full-OS платформа поверх bionic: 64 бита, heap-аллокатор, POSIX, `defaultNumber: "f64"`. Тулчейн — `ndk-clang`, изолированный бандл (репак официального NDK: clang+lld+sysroot) из пакета `@tsclang/android`; по контракту #282 PATH используется только при явном пине `builds.<n>.toolchain = "ndk-clang"`. Бандл назван `ndk-clang`, а не `clang`: изолированные бандлы ищутся глобально по всем платформам, и «взять новейший clang» не должен молча выбирать между desktop-LLVM и NDK.

**Компиляция:** `tsclang build input.tsc --platform android --emit binary` (или `--emit so`)

Таргет-тройка пинновая — `aarch64-linux-android28` (arm64-v8a; для эмуляторов x86_64 — `x86_64-linux-android28` через собственную тройку в бекенде). API 28 — минимальный уровень, на котором bionic объявляет `posix_spawn`, которую libuv v1.53 компилирует безусловно (собственный CI libuv собирает android на android-30); C11-библиотека и pthread-в-libc появились раньше (API 24). Пол (`24 → 28`, #287) — цена снятия E303: libuv-бандл 0.2.0 не линкуется против android-24-сискорута (необъявленные символы). pthread живёт в libc, поэтому:

- `-fPIE -pie` — исполняемый файл (запуск на устройстве через `adb push` + `adb shell`);
- `-shared -fPIC` — `--emit so`: библиотечная ступень binary-ранга, `<stem>.so` для JNI-обёртки в Android Studio (сборка `.apk` — зона Gradle, компилятор даёт binary/.so);
- `-lm` — математика в отдельной библиотеке;
- `-lpthread` — никогда: на bionic это жёсткая ошибка линковки.

Изолированный бандл передаёт `--sysroot` явно (после репака драйвер сам его не найдёт); PATH-пиннедый `ndk-clang` находит sysroot сам — флаг не ставится.

**Run-тир (test-engine, #283 этап 2):** бекенд `ndk-clang` зарегистрирован в `platformMatrix` (`android → ndk-clang`). Тул разрешается через env `TSC_NDK_CLANG` (путь к clang из бандла/NDK — у test-engine нет зависимости от пакетного менеджера) или из PATH; изолированный бандл дополнительно требует `TSC_NDK_SYSROOT`. Запуск — через adb: `adb push` в `/data/local/tmp/tsc_*` → `chmod 755` → `adb shell '<путь>; echo __TSC_EXIT:$?'` (adb не возвращает удалённый exit-код — он разбирается из маркера `__TSC_EXIT`) → удаление. Тройка авто-определяется по ABI устройства (`ro.product.cpu.abi`: arm64-v8a → aarch64-…, x86_64 → x86_64-… — CI-эмуляторы именно x86_64). Без устройства corpus-кейс проверяет компиляцию и скипает запуск; nightly-джоба (`android-nightly.yml`) прогоняет полный цикл на x86_64-эмуляторе (aosp-atd, API 34).

**Ограничения MVP:** `--emit exec` запрещён (`ConfigError`): android-бинарь не запускается на хосте, «run»-история платформы — это adb. Async: capability профиля — `"libuv"` (#287), планировщик выбирается флагом `--async libuv` или пресетом `builds.<n>.async = "libuv"`; без них async-код компилируется в кооперативный busy-spin (как desktop по умолчанию). При libuv-планировщике генерируется `#define TSC_SCHEDULER_LIBUV` и линковка требует кросс-собранную статическую libuv из бандла `libuv` пакета `@tsclang/android` 0.2.0+ (layout `include/` + `lib/<triple>/libuv.a`; `-I <root>/include -L <root>/lib/<triple> -luv -ldl` — pthread в bionic уже в libc, а libdl отдельна). Резолв: env `TSC_LIBUV=<корень>` → новейший изолированный бандл `libuv` → `ConfigError` с инструкцией install-or-env (#282-паттерн). Корпус: android-кейс с libuv-планировщиком скипается без `TSC_LIBUV` (skip-политика корпуса).

#### `ios` — Xcode clang через xcrun (#283)

Full-OS платформа поверх darwin: 64 бита, heap-аллокатор, POSIX, `defaultNumber: "f64"`. Apple SDK не редистрибутируем — компилятор-бандла нет, и это осознанный дизайн: компиляция идёт через `xcrun --sdk <sdk> clang` и требует macOS с Xcode Command Line Tools. Гейт #282 сохраняется: изолированный clang-бандл desktop или явный пин `builds.<n>.toolchain = "clang"`. Пакет `@tsclang/ios` (0.1.0) ставил профиль и пресеты сборок (`ios-sim` / `ios-device`) вообще без тулчейн-секции — секция `toolchains` у пакета платформы опциональна, «поставьте Xcode Command Line Tools» и была его install-историей (инструкция вместо бандла, прецедент darwin-x64). С 0.2.0 (#287) у пакета появилась тулчейн-секция с одним бандлом `libuv` (1.53.0, только darwin-arm64): он нужен не компилятору, а линковщику — `-luv` для `--async libuv`. С 0.2.1 ассет хостится в собственной репе пакета — `platform-ios`, релиз `toolchains-v1` (байты идентичны `toolchains-v2` репо platform-android: mobile-бандл — один артефакт одной сборки, задублированный, чтобы каждый пакет указывал в свою репу). Секция по-прежнему опциональна по контракту; без неё async-пресеты требуют `TSC_LIBUV`.

**Компиляция:** `tsclang build input.tsc --platform ios --emit binary` — поле `builds.<n>.sdk` выбирает SDK:

- `iphonesimulator` (дефолт) — `--target=arm64-apple-ios16.0-simulator`: симуляторный бинарь; `--emit exec` разрешён — но не прямым запуском артефакта (dyld убивает IOSSIMULATOR-платформенный macho при exec из macOS-процесса — SIGKILL без вывода): запуск идёт через vtool-ретагнутую копию (см. run-тир ниже);
- `iphoneos` — `--target=arm64-apple-ios16.0`: бинарь устройства; `--emit exec` даёт `ConfigError` (запуск — на телефоне через Xcode).

Флаги: `--target=<triple>` (только двойное тире — Apple clang отвергает однотирное `-target=`, «unknown argument»; NDK/desktop-clang понимают оба — поэтому единое написание во всех ветках), `-fPIE -pie`, `-std=c11`, без `-lm` (на darwin libm входит в libSystem). Процесс-таргеты iOS 16 — самый старый массово установленный base SDK.

**Run-тир:** бекенд `ios-sim` в `platformMatrix` (`ios → ios-sim`, macOS-only) компилирует с симуляторной тройкой (по `process.arch`: arm64-хост → `arm64-…-simulator`, intel → `x86_64-…-simulator`) — без загрузки симулятора. Прямой exec сим-слайса невозможен: dyld убивает macho с платформой IOSSIMULATOR, запущенный из macOS-процесса (код-сигнатура платформы в `LC_BUILD_VERSION`, ABI на Apple Silicon идентичен). Поэтому запуск идёт через vtool-ретагнутую КОПИЮ: `vtool -set-build-version macos 13.0 13.0 -replace -output <copy> <artifact>` (vtool входит в Xcode CLT) — артефакт остаётся настоящим сим-слайсом, патчится только копия; `--emit exec` CLI делает то же самое перед spawn.

**Ограничения MVP:** intel-хосты берут тройку `x86_64-apple-ios16.0-simulator` (arm64-сим требует arm64-хост); `.app`/Gradle-обёртки — вне компилятора (как `.apk` у android). Async: capability — `"libuv"` (#287), тот же флаг/пресет-контракт, что у android; при libuv-планировщике линковка требует libuv-бандл (`@tsclang/ios` 0.2.0+: `-I <root>/include -L <root>/lib/<triple> -luv`, без `-ldl` — Mach-O лениво биндит всё нужное), тройка следует за SDK и архитектурой хоста (`arm64-apple-ios16.0` / `arm64-apple-ios16.0-simulator` / `x86_64-…-simulator`). Резолв тот же: `TSC_LIBUV` → бандл `libuv` → `ConfigError`.

### Embedded & IoT

| Платформа | Описание | Fallback | LLVM/GCC Triple | Выходной файл | Toolchain | Флаги |
|-----------|----------|----------|-----------------|---------------|-----------|-------|
| `avr` | 8-bit AVR (Arduino Uno) | — | avr-atmel-none | .hex / .elf | avr-gcc | -mmcu=atmega328p, -Os |
| `arm` | ARM Cortex-M (STM32, nRF) | — | thumbv7m-none-eabi | .bin / .elf | arm-none-eabi-gcc | -mthumb, -mcpu=cortex-m4 |
| `esp32` | ESP32 (Xtensa / RISC-V) | — | xtensa-esp32-elf | .bin | xtensa-esp32-elf-gcc | -mlongcalls, -mauto-litpools |
| `esp8266` | ESP8266 (L106) | — | — | .bin | xtensa-lx106-elf-gcc | |
| `pico` | Raspberry Pi Pico (RP2040) | `arm` | thumbv6m-none-eabi | .uf2 | arm-none-eabi-gcc | -mcpu=cortex-m0plus |

### Retro & Legacy

| Платформа | Описание | Fallback | LLVM/GCC Triple | Выходной файл | Toolchain | Флаги |
|-----------|----------|----------|-----------------|---------------|-----------|-------|
| `dos` | MS-DOS (djgpp / x86 32-bit) | — | i386-pc-msdosdjgpp | .exe / .com | djgpp (gcc) | -march=i386 |
| `nes` | Nintendo Entertainment System (6502) | — | mos6502-nes | .nes | cc65 | -t nes -Cl |
| `spectrum` | ZX Spectrum (Z80) | — | z80-unknown-none | .tap / .z80 | z88dk (sccz80) | +zx -vn |
| `genesis` | Sega Genesis (68000) | — | m68k-unknown-elf | .bin | m68k-elf-gcc | -m68000, -nostdlib |
| `c64` | Commodore 64 (6510) | — | mos6510-c64 | .prg | cc65 / kickasm | -t c64 |
| `gb` | Game Boy Classic (LR35902) | — | lr35902-unknown-none | .gb | rgbds / gbdk-n | -mgbz80 |
| `gba` | Game Boy Advance (ARM7TDMI) | `arm` | armv4t-none-eabi | .gba | arm-none-eabi-gcc | -mthumb -mthumb-interwork |
| `3ds` | Nintendo 3DS | `arm` | armv6k-none-eabi | .cia / .3dsx | devkitARM | |
| `wii` | Nintendo Wii | — | powerpc-broadway-eabi | .dol | devkitPPC | |

### Consoles

| Платформа | Описание | Fallback | Архитектура (ISA) | LLVM Triple | GCC Triple | Toolchain | Флаги |
|-----------|----------|----------|--------------------|-------------|------------|-----------|-------|
| `ps1` | Sony PlayStation 1 | — | MIPS I (R3000A) | mipsel-unknown-none | mipsel-unknown-elf | mipsel-unknown-elf | -msoft-float, -G0 |
| `ps2` | Sony PlayStation 2 | `ps1` | MIPS III+ (R5900) | mips64r5900el-unknown-elf | mips64r5900el-ps2-elf | ee-gcc | -mhard-float, -mabi=eabi |
| `psp` | Sony PlayStation Portable | `ps2` | MIPS (Allegrex) | mipsel-scei-psp | psp-elf | psp-gcc | -march=allegrex, -fno-PIC |
| `ps3` | Sony PlayStation 3 | `desktop` | PowerPC (Cell/PPC) | ppc64-ibm-lv2 | ppu-lv2-gcc | ppu-gcc | -m64, -maltivec |
| `ps4` | Sony PlayStation 4 | `linux` | x86-64 (Jaguar) | x86_64-scei-ps4 | x86_64-pc-freebsd12* | clang | -fPIC, -target x86_64-scei-ps4 |
| `ps5` | Sony PlayStation 5 | `ps4` | x86-64 (Zen 2) | x86_64-scei-ps5 | x86_64-pc-freebsd14* | clang | -march=zen2 |
| `vita` | PS Vita | `arm` | ARM Cortex-A9 | armv7-scei-vita-eabihf | arm-vita-eabi | arm-vita-eabi | |
| `xbox` | Original Xbox | `windows` | x86 (Pentium III) | i386-pc-win32 | i386-pc-xbox-elf | msvc (i386) / nxdk | -target i386-pc-win32 |
| `xbox360` | Xbox 360 (Xenon PPC) | `desktop` | PowerPC (Xenon) | ppc-pc-xbox360 | powerpc-xbox360-elf | msvc (PowerPC) | -arch:PPC, -D_XBOX |
| `xboxone` | Xbox One | `windows` | x86-64 (Jaguar) | x86_64-pc-win32-msvc | — | msvc | -D_UWP, -guard:cf |
| `xboxseries` | Xbox Series X/S | `windows` | x86-64 (Zen 2) | x86_64-pc-win32-msvc | — | msvc | -march=zen2, -D_GAMING_DESKTOP |
| `switch` | Nintendo Switch | `arm64` | aarch64-none-elf | .nro / .nsp | devkitA64 | |

### Консоле-специфичные особенности

- **Порядок байтов:** `ps4`, `ps5`, `xbox`, `xboxone`, `xboxseries` — Little-Endian. `ps3`, `xbox360`, `wii` — **Big-Endian**. Критично для линковки данных и ресурсов.
- **Формат SELF (ps3):** исполняемые файлы PS3 — подписанные ELF (Signed ELF). После линковки обычного `.elf` требуется утилита для упаковки в `.self`. То же для `.prx`, `.pkg`.
- **PPU и SPU (ps3):** основной код компилируется для PPU (PowerPC), отдельно собираются бинарные образы для SPU (Synergistic Processing Units).
- **FPU (ps1, ps2):** часто требуется флаг `-msoft-float` или использование кастомных векторных юнитов (VU0/VU1).
- **Формат XBE/XEX:** для `xbox` базой является PE (как в Windows), но с кастомными заголовками XBE (xbox) и XEX (xbox360).
- **Формат DOL (wii):** вместо стандартного ELF используется формат DOL (Dolphin). Линковщик создаёт ELF, затем `elf2dol` конвертирует в плоский бинарник с заголовком секций.
- **Формат NRO (switch):** несмотря на совпадение архитектуры с `arm64`, Switch требует NRO (Nintendo Relocatable Object) с поддержкой динамической загрузки.
- **LLVM Triple для консолей:** официальные SDK Sony/Microsoft используют проприетарные triple. Open-source инструменты мимикрируют под triple ОС — PS4/5 основаны на FreeBSD, поэтому используется FreeBSD triple для корректной линковки библиотек.

### Параметры компиляции (справка)

| Флаг | Назначение |
|------|-----------|
| `-Os` | Оптимизация по размеру — критично для `avr`, `nes`, `gb` (ограниченная flash) |
| `-fPIC` | Позиционно-независимый код — для `linux`/`android` библиотек |
| `-nostdlib` | Исключить стандартные библиотеки — почти всегда нужно для retro и embedded |

### Публикация профиля

```bash
tsclang publish
```

Публикуется как пакет с `"type": "platform"`:

```
@nes/platform@1.0.0/
  tsc.package.json     (включая секцию platform: toolchains, пресеты builds/scripts)
  index.d.tsc
  include/             (C-заголовки: runtime, HAL)
  toolchain.cmake
```

### Примеры

#### NES (6502/cc65)

```typescript
// @nes/platform/index.d.tsc
declare platform {
    toolchain: "cc65"
    toolchainFile: "toolchain.cmake"
    allocator: "static"  // Map/Set/Array с compile-time N → BSS; без N → ошибка
    async: "state_machine"
    fpu: false
    bits: 8
    usize: "u16"
    stack_size: 256
    ram_size: 2048
    unaligned_access: false  // 6502 не поддерживает невыровненный доступ
}

declare module "std/libc" {
    function memcpy(dest: Mut<u8[]>, src: Ref<u8[]>, n: usize): void
    function memset(dest: Mut<u8[]>, c: u8, n: usize): void
    function strlen(s: Ref<string>): usize
}
```

#### ZX Spectrum (Z80/z88dk)

```typescript
// @spectrum/platform/index.d.tsc
declare platform {
    toolchain: "z88dk"
    toolchainFile: "toolchain.cmake"
    allocator: "static"
    async: "state_machine"
    fpu: false
    bits: 8
    usize: "u16"
    stack_size: 512
    ram_size: 49152  // 48 KB RAM (без ROM)
}

declare module "std/libc" {
    function memcpy(...): void
    function memset(...): void
    function strlen(...): usize
}
```

#### Sega Genesis (68000)

```typescript
// @sega/platform/index.d.tsc
declare platform {
    toolchain: "m68k-elf-gcc"
    allocator: "static"  // 64 KB Work RAM — heap возможен, но не стандартен
    async: "state_machine"
    fpu: false
    bits: 32
    usize: "u32"         // 24-bit addressing, u32 is safe upper bound
    stack_size: 4096
    ram_size: 65536  // 64 KB Work RAM
}

declare module "std/libc" {
    function memcpy(...): void
    function memset(...): void
    function memcmp(...): i8
    function strlen(...): usize
}
```

## declare library — требования библиотеки к платформе

Библиотека может декларировать требования к платформе в `index.d.tsc`. Компилятор проверяет совместимость при сборке.

```typescript
// @myco/async/index.d.tsc
declare library {
    name: "@myco/async"
    version: "1.0.0"

    requires: ["heap", "threads"]
    minHeap: 65536
    minBits: 32

    stdModules: ["std/threads", "std/sync"]
}
```

### Поля declare library

| Поле | Тип | Описание |
|------|-----|----------|
| `name` | string | Имя пакета |
| `version` | string | Версия |
| `requires` | string[] | `"heap"`, `"threads"`, `"filesystem"`, `"fpu"` |
| `minHeap` | number | Минимальный heap в байтах |
| `minBits` | number | Минимальная разрядность (8, 16, 32, 64) |
| `minStack` | number | Минимальный стек в байтах |
| `stdModules` | string[] | Требуемые std-модули |
| `staticOnly` | boolean | Fallback для no-heap платформ |

### Примеры

**Библиотека с heap:**

```typescript
// @myco/collections/index.d.tsc

declare library {
    name: "@myco/collections"
    version: "1.0.0"
    
    requires: ["heap"]
    
    // Fallback для embedded
    fallback: {
        staticOnly: true
        maxCapacity: 256
    }
}
```

**C-wrapper:**

```typescript
// @tsc/sqlite3/index.d.tsc

declare library {
    name: "@tsc/sqlite3"
    version: "3.45.0"
    
    requires: ["heap", "filesystem"]
    minHeap: 65536
    minBits: 16
    
    stdModules: ["std/fs", "std/io"]
}

declare opaque type SqliteDb { destructor: sqlite3_close }
// ...
```

**Embedded библиотека:**

```typescript
// @myco/sensor/index.d.tsc

declare library {
    name: "@myco/sensor"
    version: "1.0.0"
    
    requires: []  // no heap, no threads
    
    // Работает везде
    platforms: ["avr", "arm", "desktop"]
}
```

### Проверка совместимости

При компиляции проекта компилятор сопоставляет `declare library` с `declare platform`:

```
error: @myco/async requires "heap" but platform has allocator: "static"
  library: @myco/async/index.d.tsc
  platform: @avr/platform
  hint: use @myco/async/static or choose different library
```

```
error: @tsc/sqlite3 requires minHeap 65536 but platform has 4096
  library: @tsc/sqlite3
  platform: @arm/platform (Cortex-M0)
  hint: increase heap size or use lighter alternative
```

## Platform header resolution

Стандартные библиотеки (`std/hal`, `std/avr` и др.) имеют два уровня реализации:

```
src/runtime/
  std/                        ← desktop stubs (no-op)
    hal.h, hal_types.h
    avr.h, avr_types.h
    fs.h, net.h, io.h, ...
  platforms/
    avr/
      std/
        hal.h                 ← реальный AVR: DDRx/PORTx, TWI, SPI, USART0
        avr.h                 ← реальный AVR: <avr/io.h>, <util/delay.h>, ...
    arm/
      std/
        hal.h                 ← ARM CMSIS / HAL вызовы
    esp32/
      std/
        hal.h                 ← ESP-IDF: gpio_set_direction, i2c_master_*, ...
```

**Механизм**: `cmake/toolchain-avr.cmake` добавляет `platforms/avr` **перед** стандартным путём:

```cmake
include_directories(BEFORE "${TSCLANG_RUNTIME}/platforms/avr")
```

Когда `avr-gcc` видит `#include "std/hal.h"`, он находит `platforms/avr/std/hal.h` первым.
Для всего, чего нет в платформенной директории, fallback идёт в `src/runtime/std/`.

**Codegen не трогаем** — он всегда эмитирует `#include "std/hal.h"`. Логика выбора
реализации полностью в build system. Это стандартный подход avr-libc, CMSIS, ESP-IDF.

**Разделение типов**: каждый модуль разбит на два файла:
- `hal_types.h` — только typedef/enum (безопасно включать из платформенного header)
- `hal.h` — включает `hal_types.h` + desktop no-op stubs

Платформенный `platforms/avr/std/hal.h` включает `hal_types.h` (не `hal.h`),
чтобы не получить конфликт переопределения функций.

**Добавить новую платформу**:
1. Создать `src/runtime/platforms/<name>/std/` с нужными заголовками
2. Добавить `cmake/toolchain-<name>.cmake` с `include_directories(BEFORE ...)`
3. Опционально — platform profile `.d.tsc` для type-checking

## Pipeline сборки

```
src/*.tsc  →  <outDir>/c/*.c + CMakeLists.txt  →  <outDir>/myapp (или .hex)
              ↑                                    ↑
           tsclang build (transpile)          cmake + gcc/avr-gcc
```

Структура `outDir`:
```
build/desktop/
  c/              ← сгенерированные .c и .h
  CMakeLists.txt
  myapp           ← бинарь (emit: binary)

build/avr/
  c/
  CMakeLists.txt
  myapp.hex       ← (emit: hex)
```

## CLI команды

Таблица — команды CLI. Реализованные команды составляют единый список с `tsclang --help`; строки с пометкой `[NOT YET]` — зафиксированный план.

| Команда | Описание |
|---------|----------|
| `tsclang build` (`b`) | Компиляция `.tsc` → C / бинарник / прошивка |
| `tsclang run` | Запуск именованного скрипта из `tsc.package.json` |
| `tsclang debug` | Отладка под gdb/lldb |
| `tsclang test` (`t`) | Запуск тестов из `test/` |
| `tsclang init` | Создать новый проект |
| `tsclang lint` (`l`) | Линтер (`prefer-const`, `no-unreachable`, `no-unused-var`) + форматтер (`--format`, запись на месте) |
| `tsclang explain` | Объяснение кода ошибки |
| `tsclang emit-dts` | Генерация `.d.tsc` |
| `tsclang lsp` | Language Server (stdio) |
| `tsclang validate-config` | Проверка `tsc.package.json` |
| `tsclang install` (`i`) | Установить зависимости |
| `tsclang update` (`u`) | Обновить lock-файл |
| `tsclang remove` (`r`) | Удалить зависимость |
| `tsclang search` (`s`) | Поиск пакетов |
| `tsclang publish` (`p`) | Упаковка пакета в `.tspkg` |
| `tsclang doctor` | Диагностика окружения и проекта (тулчейны, манифест, обновление) |
| `tsclang platform install <name>[@spec]`/`update [name]`/`search`/`list`/`remove <name>` | Платформы как пакеты: установка из реестра-каталога с semver-резолвом спеки (#280: exact/диапазон/bare против истории версий каталога; dependencies хранят спеку — bare пишет каре, lock — точную версию; `minCli`-гейт), builds/scripts по правилам имён, владение записями через lock-снапшоты, тулчейны в `~/.tsclang/platforms/` — скачивание с согласием, см. «Подключение к проекту»; обновление в пределах спеки из `dependencies` (exact = пин, не трогается; легаси-манифест — до latest; старые каталоги тулчейнов остаются; не-TTY без `--yes` только печатает доступные обновления), поиск, удаление. Группа диспетчеризована (`platform`/`platform --help` — help группы, `platform <cmd> --help` — справка подкоманды, неизвестная подкоманда/опция — ошибка). Все пять подкоманд реализованы (реестр v1: кэш с TTL, гейты `--offline`/`TSC_NO_NETWORK`, env `TSC_REGISTRY`/`TSC_CATALOG_CACHE`; `remove` — чистка по lock-снапшотам: правленые записи остаются с warning) |

Имена команд пакетного менеджера — пересечение мускульной памяти npm (TS-аудитория) и cargo (системные программисты): `install`/`update`/`search`/`publish` совпадают у обоих; для удаления мажоритарное у pnpm/cargo/deno/bun — `remove`. Однобуквенные алиасы — та же логика: `i`/`u`/`r` повторяют npm/pnpm/bun, `b`/`t` — cargo (`cargo b`/`cargo t`), `s` — npm (`npm s`), `l`/`p` — мнемонические (однобуквенных референсов нет, буквы свободны и очевидны). `run` сознательно без алиаса: `r` занят `remove` (npm-семантика), а npm-мышка для `run` однобуквенного алиаса тоже не имеет. Остальные команды (`debug`, `explain`, `emit-dts`, `lsp`, `validate-config`, `init`, `doctor`) алиасов не имеют. Отдельной команды `format` нет: форматтер — опция `lint --format` (дополнительное действие после линта; exit-код не меняет — форматирование не чинит диагностики, толерантный режим `--fix`).

- Если build не указан — используется `"desktop"` или первый в списке
- Параметры build переопределяют дефолтные настройки компилятора

### Глобальные опции

| Флаг | Сокращение | Описание |
|------|------------|----------|
| `--version` | `-v` | Версия CLI |
| `--help` | `-h` | Общий help; `tsclang <команда> --help` — справка по команде (для команд без отдельной справки печатается общий help) |
| `--no-color` | — | Отключить цветной вывод |

### Соглашения выхода

- `tsclang` без аргументов — печатает help, exit **0**
- Неизвестная команда — `unknown command '<cmd>'`, exit 1
- Неизвестная опция — `unknown option '<flag>' for '<cmd>'`, exit 1: опечатки (`--outdir`, `--out-dir`) не игнорируются молча
- Инлайн-форма `--опция=значение` не поддерживается (кроме `lint --rule=<имя>`) — ошибка с подсказкой использовать пробел

## `tsclang install` vs `tsclang update` vs `tsclang remove`

Все три команды работают с тремя артефактами сразу: `dependencies`/`devDependencies` манифеста, lock-файл `tsc.package.lock` и каталог `tsc_packages/`. Семантика — как у npm: команды касаются манифеста, lock-файл коммитится и обеспечивает воспроизводимость.

| | `tsclang install` | `tsclang update` | `tsclang remove` |
|---|---|---|---|
| Без аргументов | синхронизирует lock с манифестом | пересолвит все constraints, синхронизирует lock (авто-install) | ошибка `missing package name` |
| С именем пакета | добавляет в `dependencies` манифеста, пинит точную версию в lock | пересолвит constraint этого пакета из манифеста | вычищает из манифеста, lock и `tsc_packages/<имя>/` |
| Результат | `Installed <имя>@<версия>` / `N installed, M updated, K removed` | `Updated <имя> <старая> -> <новая>` / `Updated N packages` | `Removed <имя>`; не установлен → exit 1 |

Обе bare-команды синхронизируют lock через один общий механизм (#419): lock всегда зеркалит **полное** дерево манифеста — `dependencies` + `devDependencies` — как `package-lock.json` у npm (omit-режим влияет на установку, не на содержимое lock; `npm update` для того же дерева all-or-nothing). Инвариант: после любой bare-команды lock одинаков, с какими бы флагами она ни запускалась — вырезание dev-записей `--production` и их молчащее возвращение `update` (flip-flop прод-состояния) устранены.

### Флаги `tsclang install`

| Флаг | Описание |
|------|----------|
| `--production` | Установить только `dependencies`, без `devDependencies` — **установка**, не lock: lock всегда записывает полное дерево (npm-паритет, #419). Материализация registry-зависимостей пока не реализована, поэтому сегодня флаг не имеет наблюдаемого эффекта |

NOT YET (реестр не реализован): сокращение `-p`, флаги `--dev`/`-d` (только devDependencies) и `--force`/`-f` (игнорировать несовместимости зависимостей).

### Добавление и удаление зависимостей

```bash
tsclang install                     # синхронизировать lock с манифестом
tsclang install mylib               # latest: ^<версия> в dependencies + lock
tsclang install mylib@^1.2.0        # constraint как указан
tsclang install greetlib-2.0.0.tspkg# распаковать локальный архив (source: local)
tsclang install git+https://github.com/example/mylib
tsclang remove mylib                # манифест + lock + tsc_packages/mylib/
```

`tsclang install <пакет>` в каталоге без `tsc.package.json` создаёт минимальный манифест (npm-поведение), а не падает.

### `tsclang remove`

Удаление без запроса подтверждения: операция локальна и обратима (`tsclang install <имя>` вернёт пакет) — ни npm, ни cargo подтверждение не спрашивают. Пакета нет ни в манифесте, ни в lock, ни в `tsc_packages/` → `package '<имя>' is not installed`, exit 1.

## `tsclang update` подробно

```bash
tsclang update                          # пересолвить все зависимости манифеста
tsclang update mylib                    # пересолвить одну
```

Constraint берётся из `dependencies`/`devDependencies` манифеста, резолвится в точную версию (максимальная удовлетворяющая constraint). Вызов без имени обновляет все зависимости и синхронизирует lock с манифестом (авто-`install`) — lock-файл никогда не стирается. Пакета нет в манифесте → `package '<имя>' is not in tsc.package.json`, exit 1.

Ре-резолву подлежат только записи, которыми управляет реестр (#417). Platform-записи (владение через lock-снапшоты `platform`, пины версии/архива из каталога) и git/local-записи (`source` ≠ `registry`) `update` не трогает: их спека в `dependencies` — не реестровый диапазон, ре-резолв тихо портил бы версию, рассинхронизируя её с `integrity`-пином. Bare-`update`/bare-`install` оставляют такие записи как есть (note в stderr); именованный `tsclang update <имя>` для них — exit 1 с подсказкой: platform → `tsclang platform update`, git/local → reinstall. Имя вне реестра без lock-записи — exit 1 (`not found in the registry`) во всех ветках — именованной и обеих bare (sync-циклы `install`/`update`, #426), а не мусорная version от фолбэка резолвера и не тихий скип с exit 0.

NOT YET: `--force`/`-f`, обновление нескольких пакетов за один вызов.

### Будущие команды пакетного менеджера (NOT YET)

`outdated` (что устарело), `list`/`tree` (дерево установленных), `why` (зачем dependency), `cache` (управление `~/.tsclang/cache/`), `link`/`unlink`. Появятся вместе с инфраструктурой реестра.

## `tsclang build` подробно

```bash
tsclang build                 # собрать дефолтный build
tsclang build <name>          # собрать конкретный build
tsclang build hello.tsc       # одиночный файл → binary

# флаги (override конфига)
tsclang build --emit c        # только генерация C
tsclang build --emit binary   # C + компиляция в бинарь
tsclang build --emit hex      # C + avr-gcc → .hex
tsclang build --emit flash    # C + avr-gcc → .hex + avrdude → прошивка
tsclang build --emit cmake    # только CMakeLists.txt (без компиляции .c)
```

Значение `--emit` валидируется (после разрешения флага и `builds.<name>.emit`): неизвестное
значение — ошибка `ConfigError: unknown emit value 'foo' (valid: c, binary, exec, so, hex, flash, wasm, cmake, dts)`,
exit 1 (никогда не «молча как c»).

Ось `--emit` — лестница пайплайна: каждое значение включает предыдущую ступень desktop-цепочки
и добавляет одну. Desktop: `c` → `binary` → `exec` (запуск собранного артефакта). Embedded:
`c` → `hex` → `flash` (прошивка). `so` — библиотечная ступень `binary` (android `.so` для JNI/Gradle). `wasm` — свой конец цепочки; `cmake` — альтернативный выход
со ступени C (только CMakeLists.txt, без компиляции); `dts` — декларационный выход без кодогена:
`.d.tsc` для потребителей TSClang-библиотеки (тот же эмиттер, что у `tsclang emit-dts`, но с
поддержкой `outDir`). Симметрия: `exec`:binary = `flash`:hex —
артефакт остаётся на диске, emit добавляет действие последней мили. `--command` — ортогональный
люк с любой ступени (произвольная shell-команда после сборки); для `exec` он избыточен и
запрещён: `--emit exec` + эффективный `--command` (флаг или `builds.<name>.command`) →
`ConfigError: --emit exec already launches the built artifact`, exit 1. Аргументы и окружение
программы — часть команды: `--emit binary --command "./out/hello --port 8080"`.

Внешние тулзы проверяются до запуска (pre-check `--version`): `--emit binary`/`exec` — clang
(дефолт desktop-таргета; ссылочная платформа `@tsclang/desktop` — LLVM/Clang, #282); android-таргет — `ndk-clang` (тот же компилирующий ранг плюс `--emit so`); `--emit hex`/`flash` —
avr-gcc и avr-objcopy; `flash` дополнительно — avrdude; `--emit wasm` — emcc. Резолв тулчейна:
изолированный кеш платформы — всегда; PATH — только при явном пине `builds.<n>.toolchain`.
Отсутствие без пина — `ConfigError: --emit <value> requires a toolchain '<name>' — none is configured`
с хинтами install-or-pin, exit 1; пин без находки — `ConfigError: --emit <value> requires <tool> in PATH`
с per-OS подсказкой — вместо падения с пустой диагностикой `tool failed:`. Если компилятор найден, но упал без единой строки в
stderr (типично на Windows: gcc, вынутый из MSYS2-окружения, умирает до печати диагностики),
после `gcc failed:` печатается подсказка о вероятной причине.

tsclang build --out-dir ./dist # переопределить outDir
tsclang build hello.tsc --no-cache  # пересобрать, минуя кэш компиляции
tsclang build hello.tsc --emit exec                       # собрать и запустить (без shell)
tsclang build hello.tsc --emit binary --command "out\hello"   # win: запуск произвольной командой
tsclang build hello.tsc --watch --emit exec           # цикл разработки: пересборка + перезапуск
```

- Если build не указан — используется `"desktop"` или первый в списке
- Параметры build переопределяют дефолтные настройки компилятора
- `--command "<cmd>"` — пост-билд команда; эквивалент `builds.<name>.command` в манифесте (см. «Поля build конфига → command»)
- Входной файл: первый позиционный аргумент (значения флагов пропускаются — `--emit c hello.tsc`
  компилирует `hello.tsc`, не `c`); без позиционного — `main` из `tsc.package.json`;
  позиционный может быть именем сборки (`tsclang build uno`)

## Запуск программы (`--emit exec`)

Запуск собранной программы — ступень лестницы emit, отдельной go run-подобной команды
нет (старая `run` с такой семантикой удалена). `--emit exec` = `--emit binary`
(gcc, артефакт остаётся на диске) + запуск артефакта
прямым spawn по абсолютному пути, **без shell** — синтаксис пути (`out\hello` vs `./out/hello`)
не зависит от платформы. Именованные задачи проекта — `tsclang run` (npm-семантика,
раздел `scripts` выше).

```bash
tsclang build hello.tsc --emit exec          # собрать, запустить, дождаться выхода
tsclang build hello.tsc --watch --emit exec  # цикл разработки: пересборка + перезапуск
```

- Код выхода программы становится кодом выхода CLI (как раньше у старой `run`).
- `--watch --emit exec`: перед перезапуском дерево процессов программы завершается
  (`taskkill /T` на Windows, SIGTERM группе на Unix) — та же машинерия, что у `--command`.
- Аргументы и окружение программы — «выпускаемся» в `--command` (лестница 80/20):
  `--emit binary --command "./out/hello --port 8080"`. Прежний синтаксис `run -- --foo bar`
  удалён вместе со старой командой.
- `--emit exec` + эффективный `--command` (флаг или `builds.<name>.command`) — конфликт:
  `ConfigError: --emit exec already launches the built artifact`, exit 1.
- Манифест: `builds.dev = { "emit": "exec" }` — работает через `tsclang build dev`.
- Подробная семантика shell-команд (`TSC_OUT_DIR`, watch-респаун, безопасность) — в разделе `command` выше.

## `tsclang test` подробно

```bash
tsclang test              # запустить тесты из test/
tsclang test my-tests     # запустить тесты из my-tests/
```

Ищет `*.test.ts` файла в указанной директории (по умолчанию `test/`), запускает каждый через `tsx` как subprocess, проверяет exit code.

### Структура тестового проекта

```
myapp/
  src/
    main.tsc
    math.tsc
  test/
    math.test.ts
  tsc.package.json
```

### Формат тестового файла

```typescript
import { describe, test } from "../packages/test-engine/test-engine/engine"

describe("math", () => {
  test("sum works", {
    input: `console.log(sum(1, 2))`,
    expect: { toBe: 3 }
  })
})
```

### Встроенный при `tsclang init`

`tsclang init` создаёт `test/main.test.tsc` с примером теста.

### Делегирование

`tsclang test` сам компилирует каждый `*.test.tsc` (через `compileTsc` + gcc) и запускает бинарник — без отдельного CLI. Отдельный standalone-раннер `tsclang-test` удалён: он дублировал запуск, судил о результате по exit code и не использовался ни одной командой. Движок тестов компилятора живёт в `@tsclang/test-engine` (`packages/test-engine`, см. 16-compiler.md → Test Engine API).

## `tsclang init` подробно

```bash
tsclang init myapp                    # executable (desktop)
tsclang init blink --avr              # executable под AVR (прошивка)
tsclang init mylib --library          # TSClang-библиотека
tsclang init sqlite3 --declaration    # C-wrapper
tsclang init --type package           # родовый пакет
```

| Пресет | Короткий | Что создаёт |
|--------|----------|-------------|
| (без флага) | — | executable: `builds.desktop` + `scripts` start/dev + `src/main.tsc` + `test/main.test.tsc` |
| `--avr` | — | executable для AVR: `builds.avr` (профиль avr, `emit: "flash"` + конфиг прошивки) + `scripts` flash + те же файлы |
| `--library` | `-l` | TSClang-библиотека: `index.tsc` + `builds.dts` + `scripts` dts |
| `--declaration` | `-d` | C-wrapper: рукописный `index.d.tsc` (только `declare`-конструкции) |
| `--platform` | `-p` | манифест platform profile (продвинутый сценарий, без шаблона файлов) |
| `--type <знач>` | — | явный тип; шорткаты выше приоритетнее |

Позиционный аргумент — имя проекта и создаваемый каталог: `tsclang init myapp` → каталог
`myapp/`. Без аргумента — проект в текущей директории, имя пакета по умолчанию `myapp`.
Файлы шаблонов не перезаписываются, если уже существуют (кроме `tsc.package.json`).

### executable (default)

```
myapp/
  tsc.package.json
  src/
    main.tsc            # console.log("Hello, World!");
  test/
    main.test.tsc       # самопроверяющийся тест add(1, 1) = 2
```

`tsc.package.json` (точный вывод init):

```json
{
  "name": "myapp",
  "version": "0.1.0",
  "type": "executable",
  "main": "src/main.tsc",
  "builds": {
    "desktop": { "emit": "binary", "outDir": "build/desktop", "optimize": "O2" }
  },
  "scripts": {
    "start": "tsclang build --emit exec",
    "dev": "tsclang build --watch --emit exec"
  }
}
```

`tsclang run dev` — цикл разработки (watch + перезапуск артефакта), `tsclang run start` —
сборка и запуск.

### --avr

Файлы те же (executable), манифест:

```json
{
  "name": "blink",
  "version": "0.1.0",
  "type": "executable",
  "main": "src/main.tsc",
  "builds": {
    "avr": {
      "profile": "avr",
      "mcu": "atmega328p",
      "emit": "flash",
      "outDir": "build/avr",
      "optimize": "Os",
      "flash": {
        "programmer": "arduino",
        "port": "/dev/ttyUSB0",
        "baud": 115200
      }
    }
  },
  "scripts": {
    "flash": "tsclang build --build avr"
  }
}
```

`tsclang run flash` = сборка + прошивка через avrdude одной командой. `flash.programmer`
и `flash.port` — плейсхолдеры под конкретную плату: поменяйте под своё подключение
(`--emit flash` требует оба поля). `optimize: "Os"` — норма для embedded.

### --library

```
mylib/
  tsc.package.json
  index.tsc            # export function hello(): string
```

`tsc.package.json`:

```json
{
  "name": "mylib",
  "version": "0.1.0",
  "type": "library",
  "builds": {
    "dts": { "main": "index.tsc", "emit": "dts", "outDir": "build/dts" }
  },
  "scripts": {
    "dts": "tsclang build --build dts"
  }
}
```

`tsclang run dts` генерирует `build/dts/index.d.tsc` — декларации для потребителей
библиотеки (см. раздел TSClang-библиотека выше: `.d.tsc` — артефакт сборки, не исходник).

### --declaration

```
sqlite3/
  tsc.package.json
  index.d.tsc          # declare function example_add(...); declare const EXAMPLE_OK
```

`tsc.package.json`:

```json
{
  "name": "sqlite3",
  "version": "0.1.0",
  "type": "declaration"
}
```

`index.d.tsc` — рукописный исходник C-wrapper'а: замените шаблонные декларации на
реальный API обёртываемой C-библиотеки (см. раздел C-wrapper выше).

## `tsclang lsp`

LSP-сервер для интеграции с IDE (VS Code, JetBrains, Neovim и любой LSP-совместимый редактор).

```bash
tsclang lsp           # запустить LSP-сервер (stdio transport)
```

**Реализовано** (stdio): `initialize`, `hover`, `completion`, `definition`, `didOpen`/`didChange` — индекс символов текущего файла (функции, переменные, методы).

**Roadmap:** TCP transport (`--port`), find references, rename, diagnostics (push при сохранении), интеграция форматтера (`lint --format`).

## `tsclang doctor`

Диагностика окружения и проекта (конвенция `npm doctor` / `flutter doctor`). Опции: `--project` (только манифест), `--tools` (только тулчейны), `--fix` (применить манифест-фиксы без вопросов; PATH не трогает).

```bash
tsclang doctor             # полный отчёт
tsclang doctor --project   # только tsc.package.json
tsclang doctor --fix       # дописать недостающие builds/scripts по пресету init
```

**Секции отчёта:** Platform (ОС/архитектура), Version (версия + источник: npm или dev-линк), Update (npm registry), Project (`tsc.package.json`: валидация как `validate-config`, наличие `main`, недостающие `builds`/`scripts` против пресета `init`), Platforms (установленные платформы проекта из `tsc_packages`: каждый тулчейн — `[ok] isolated <версия> (<bin-каталог>)` / `[ok] system (found in PATH)` / `[x] not found` + hint `tsclang platform install <имя>`; отсутствующий тулчейн платформы — informational, exit-код не меняет — `emit c` + системные тулчейны валидны; секция полностью локальна, сети не касается), Toolchains (профиль из `builds`: desktop → clang+cmake, опц. lldb — LLVM-мир, #282; embedded → avr-gcc+avr-objcopy+avrdude; wasm → emcc).

**Метки:** `[ok]` / `[!]` (чинимо) / `[x]` (отсутствует) / `[~]` (опционально, на exit-код не влияет). Exit 0 — проблем нет, 1 — есть обязательные `[!]`/`[x]` или диагностики манифеста.

**Интерактив:** в TTY спрашивает перед секциями и предлагает каждый фикс как `(a)uto / (m)anual / (s)kip` с JSON-превью до записи; упавший авто-фикс печатает причину и ручную инструкцию. Тулчейн «установлен, но не в PATH» (поиск в типичных местах: `C:\Program Files\LLVM\bin`, `C:\msys64\mingw64\bin`, `C:\MinGW\bin`, emsdk, `/usr/local/bin`…) → PATH-фикс автоматически на Windows (PowerShell `[Environment]::SetEnvironmentVariable("Path", …, "User")`, не `setx` — обрезает 1024 симв.), на unix — ручная инструкция. Без TTY — тот же отчёт без вопросов, сразу ручные инструкции.

**Сеть:** единственное сетевое обращение CLI — `GET https://registry.npmjs.org/tsclang/latest` с таймаутом 3 с. Любой сбой тихо печатает `check failed (offline?)`; отчёт из-за сети не падает. npm-установкам предлагается `update available`, dev-линкам — `not applicable`. Env-гейты: `TSC_DOCTOR_NO_UPDATE=1` — не ходить в сеть, `TSC_DOCTOR_INTERACTIVE=1` — форсировать интерактив под пайпом (CI/тесты).

**Ограничения:** тулчейны не устанавливает (печатает winget/pacman/apt-инструкцию или `tsclang platform install`), pm-пакеты не проверяет, MSVC не детектит и не PATH-чинит — desktop clang/LLVM-only, msvc не наша забота (#282).

## Быстрый старт

```bash
npm install -g tsclang   # установить компилятор
tsclang init myapp       # создать проект
cd myapp
tsclang install          # установить зависимости
tsclang build src/main.tsc --emit exec    # собрать и запустить
```

## Источники зависимостей (все варианты вместе)

```json
{
  "dependencies": {
    "@myco/mylib": "^1.0.0",
    "@scope/sdl2": ">=2.28.0",
    "@types/sqlite3": ">=3.44.0",
    "sqlite3": ">=3.44.0"
  },
  "devDependencies": {
    "@tsc/test": "^1.0.0",
    "@tsc/lint": "^0.2.0"
  }
}
```

## devDependencies

Зависимости разработки — не попадают в публикуемый пакет, не устанавливаются с `--production`.

**Типичное содержимое:**
- Тест-фреймворки (`@tsc/test`)
- Lint-инструменты (`@tsc/lint`)
- Тайпинги для C-библиотек (при разработке C-wrapper'ов)
- Build-инструменты

**Поведение при установке:**

| Команда | Устанавливает |
|---------|---------------|
| `tsclang install` | `dependencies` + `devDependencies` |
| `tsclang install -p` / `--production` | только `dependencies` |
| `tsclang install -d` / `--dev` | только `devDependencies` |

**Lock (#419):** режим установки не влияет на lock — `tsc.package.lock` всегда записывает полное дерево (`dependencies` + `devDependencies`), как `package-lock.json` у npm. `--production` вырезал dev-записи из lock и следующий `bare update` молча возвращал их (flip-flop прод-состояния) — устранено: обе bare-команды (`install`, `update`) синхронизируют lock одним общим механизмом полного дерева.

**Публикация:**

`devDependencies` автоматически исключаются из пакета при `tsclang publish` — поле `files` не нужно explicitly перечислять.

## Версионирование

**Semver строка** — полный semver: `^1.0.0`, `~1.2.0`, `>=1.0.0`, `1.0.0`

## Резолюция semver-зависимостей

Для зависимостей заданных строкой компилятор ищет в следующем порядке:

1. **Система** — `pkg-config` проверяет наличие и версию
   - Найдена и версия удовлетворяет constraint → используем, ничего не скачиваем
   - Не найдена или версия не подходит → переходим к шагу 2
2. **Реестр** (`registry.tsclang.org`) — скачивает и собирает нужную версию
   - _(реестр не реализован)_ → ошибка компилятора с подсказкой:
     ```
     error: @scope/sdl2 >=2.28.0 not found
     hint: install it manually, e.g.:
       apt install libsdl2-dev
       brew install sdl2
     ```

Версия найденной через `pkg-config` системной библиотеки **записывается в lock-файл**. При последующем `tsclang install` если система предоставляет другую версию — ошибка:
```
error: lock file requires sdl2 2.28.5, system has 2.26.0
hint: run `tsclang update` to re-resolve, or install the required version:
  apt install libsdl2-2.28-dev
  brew install sdl2@2.28
```

Конфликты между зависимостями (несовместимые constraints на одну C-библиотеку) детектируются при `tsclang install` — до генерации CMake:
```
error: dependency conflict
  @pkg-a requires sdl2 >=2.28.0
  @pkg-b requires sdl2 <2.20.0
  hint: pin a compatible version in tsc.package.json:
    "sdl2": "2.19.0"
```

## Реестр

- **v1 — JSON-каталог в GitHub-репозитории TSClang** (`packages/registry/catalog.json`): `{version, packages: [{name, type, version, description, location}]}` — `location` — URL `.tspkg` + sha256; плоские `version`/`location` — latest. Запись может нести **историю версий** (#280): `versions: {"0.3.1": {location: {url, sha256}, minCli?: "0.9.0"}, …}` — канонические semver-ключи (`X.Y.Z[-pre]`), карта ОБЯЗАНА содержать плоский latest с тем же URL (рассинхрон — ошибка схемы, ловится при парсинге), у каждой версии опциональный `minCli` — минимальная версия CLI. Клиент без поддержки истории продолжает резолвить плоские поля. Никакого выделенного сервиса (`registry.tsclang.org` — отложено). Схема версионируется (`version: 1`); неизвестная версия — явная ошибка, не тихий сбой. Кэш каталога `~/.tsclang/platform-catalog-cache.json` с TTL 5 минут (env `TSC_CATALOG_CACHE` переопределяет путь); `TSC_REGISTRY` — путь к файлу или URL (читается напрямую, без кэша и сети).
- Официальные платформы-пакеты живут в монорепо (`packages/platforms/<name>/`: манифест + `index.d.tsc`-профиль), архивы публикуются publish-механикой в `packages/registry/archives/` (флоу — `packages/registry/README.md`):
  - **`@tsclang/desktop`** (эталон платформы-пакета, #275): пресет `builds.desktop` (`emit: "exec"` — clang-сборка и запуск), скрипты `desktop:start` / `desktop:dev` (watch). Тулчейн `clang` едет комплектом с 0.4.0 (#282): llvm-mingw на win32 / LLVM на posix в GitHub-релизе `toolchains-v2`; система при установке не сканируется — изолированный кеш или печатная инструкция (см. «Тулчейны при установке»). Тест `reference-platform` (сьют 13-build/platform) держит каталог и архивы в синхроне: sha256, состав архива, совпадение с исходником, и прогоняет краш-тест «чистая машина → install → build → запуск».
  - **`@tsclang/avr`** (#276): пресет `builds.avr` (`emit: "hex"`), скрипт `avr:flash` (`--emit flash`). Профиль перекрывает встроенный `avr` (target avr, static-аллокатор, `console_uart` 9600, `toolchain: "avr-gcc"`). Тулчейны `avr-gcc` (Zak's build) и `avrdude` едут комплектом с 0.2.0 (#278).
  - **`@tsclang/wasm`** (#276): пресет `builds.wasm` (`emit: "wasm"`), runtime — `runtime_wasm.h`. Профиль `wasm` не встроен в компилятор — пакет единственный источник профиля (heap-аллокатор, f64, `toolchain: "emcc"`). Тулчейн `emcc` (emsdk wasm-binaries + portable python/node) — комплектом с 0.2.0 (#278).
  - **`@tsclang/android`** (0.2.0, #283 + #287): пресеты `builds.android` (`emit: "binary"` — PIE), `.so`-сборка и `android-async` (`async: "libuv"`); профиль — встроенный `android`, API-пол 28 (см. выше). Тулчейны: `ndk-clang@30.0.16248370` (репак NDK r30: clang+lld+sysroot, релиз `toolchains-v1` репо `platform-android`; полная матрица хостов — `win32-x64` / `linux-x64` / `darwin-arm64`) и `libuv@1.53.0` (mobile-ассет `libuv-1.53.0-mobile.tar.gz`, релиз `toolchains-v2` того же репо; один хост-независимый ассет на все os-arch — кросс-собранная статическая либа не зависит от машины, где крутится компилятор).
  - **`@tsclang/ios`** (0.2.1, #283 + #287): компилятор — Xcode CLT на macOS (SDK не редистрибутируем; гейт #282 через пин `builds.<n>.toolchain = "clang"`). Пресеты `builds.ios-sim` / `builds.ios-device` (SDK через `builds.<n>.sdk`) и `ios-sim-async` (`async: "libuv"`). Тулчейн-секция опциональна; с 0.2.0 в ней бандл `libuv` 1.53.0 (mobile-ассет, darwin-arm64), с 0.2.1 — из собственной репы `platform-ios` (тег `toolchains-v1`, байты те же) — линковка `-luv` для async-пресетов, прецедент «секция появилась позже, контракт не сломан».
  - **Бандлы тулчейнов** (#278): `toolchains.<имя>.downloads["<os>-arch"]` указывает на ассеты GitHub-релизов профильных репо (`github.com/tsclang/platform-{desktop,avr,wasm,android,ios}/releases/download/<тег>/…` — каждый пакет указывает в свою репу; mobile-ассет libuv — единственное исключение дублирования: один и тот же артефакт залит и в platform-android `toolchains-v2`, и в platform-ios `toolchains-v1`, байты и sha идентичны), не на прямые ссылки upstream — контракт sha256 (перезаливы upstream не ломают потребителей), одна точка доверия и лицензионно чистая редистрибуция (`TSC_BUNDLE_NOTICE.txt` внутри архива). Тег = версия матрицы: `toolchains-v1` (0.3.0: gcc, avr-gcc, avrdude, emcc + android 0.1.1: ndk-clang), `toolchains-v2` (0.4.0: clang/LLVM-only для desktop, #282 — без gcc-алиасов: posix — портативные бинари upstream LLVM, win32 — llvm-mingw, LLVM 23.1.5 совпадает по всем таргетам; + #287: `libuv-1.53.0-mobile.tar.gz` — ПЕРВЫЙ бандл, собираемый из исходников: libuv v1.53.0 кросс-компилируется cmake на darwin-раннере в 5 слайсов — android arm64/x86_64 через toolchain-файл NDK r30 с `ANDROID_PLATFORM=android-28`, ios device/sim-x86_64/sim-arm64 через `CMAKE_SYSTEM_NAME=iOS`; в platform-ios это тег `toolchains-v1`). Матрица покрывает `win32-x64`, `linux-x64`, `darwin-arm64` (+ `darwin-x64` у avrdude/emcc); `darwin-x64` (Intel-маки) для clang/avr-gcc непокрыт — desktop пользуется системным clang (Xcode CLT, единственное честное исключение PATH-семантики #282), avr-gcc — brew-инструкция; ОС без записи downloads получает per-OS инструкцию (`instruct`). Posix-бандлы собирает CI профильных репо (exec-биты — метаданные tar; кросс-архитектурная упаковка разрешена — бинари при сборке не исполняются); darwin-arm64 avr-gcc/avrdude собираются из исходников CI репо platform-avr. Сборка бандлов — `packages/registry/scripts/build-bundles.mjs [--only <тулчейн>] [--target <os-arch>]` (переупаковка в layout `bin/`-наверху; NDK: zip-архивы распаковывает `unzip` на linux — GNU tar zip не читает, win32/macos tar (bsdtar) читают; darwin-дистрибутив NDK — `.dmg` через hdiutil, копирование тома `cp -L` — внутри dmg симлинки `bin/clang` и пр. АБСОЛЮТНЫЕ, указывают в точку монтирования, и после `hdiutil detach` они бы повисли (`cpSync` с `dereference: true` такие ссылки не разворачивает — проверено на CI darwin); детали — `packages/registry/README.md`); обновление версии тулчейна — новый тег релиза + новая запись downloads, ассеты существующего тега не перезаписываются.
  - Corpus-кейсы install/build для avr/wasm — на архивах-фикстурах (ноль сети); build-кейсы гейтятся маркером `needs-tools` (реальные `avr-gcc`/`emcc` могут отсутствовать на машине — skip-политика корпуса).
- Платформы (`type: "platform"`) ставятся группой `tsclang platform install/update/search/remove/list`; их тулчейны скачиваются в `~/.tsclang/platforms/<платформа>@<версия>/<тулчейн>@<версия>/` (`.tar.gz`, sha256, системный `tar`).
- **Визард первого запуска**: первый запуск любой команды в интерактивном терминале без `~/.tsclang` показывает чекбоксы платформ (desktop предвыбран; Enter — предвыбранные, номера/имена — произвольный набор, `s` — пропустить навсегда) и ставит тулчейны выбранного той же механикой, что `platform install` — только машинный уровень, манифест проекта не изменяется. Любой исход (включая «платформы нет в реестре» → `not available` + подсказка `install later`) пишет маркер `~/.tsclang/wizard.json` — визард не спрашивает повторно. Гейты: без TTY (CI, пайпы) — молча пропускается, `TSC_WIZARD=off`/`0` — отключение, `TSC_WIZARD_INTERACTIVE=1` — форсировать (тесты).
- Публикация `.tsc` пакетов и `.d.tsc` деклараций для C-либ; npm-мост (npm как источник пакетов) — после первых чужих платформ.
- Сеть: таймауты и тихий офлайн-провал (паттерн doctor), гейты `TSC_NO_NETWORK` / `--offline`; для тестов — локальный каталог-фикстура через `TSC_REGISTRY`. Реестр помечает `type` пакета явно (факт из манифеста, не описание) — `platform search` разделяет платформы и библиотеки.

## Flat dependency tree

TSClang использует единый (flat) список зависимостей — как Cargo и Go, а не вложенные `node_modules`.

```
❌ node_modules style (nested — каждый пакет тянет свою версию):
  myapp/node_modules/@myco/a/node_modules/@myco/utils@1.0.0
  myapp/node_modules/@myco/b/node_modules/@myco/utils@2.0.0

✅ Flat style (одна версия на проект):
  @myco/utils@2.1.0   ← максимальная версия, удовлетворяющая всем constraints
```

**Алгоритм резолюции:**
1. Собрать все constraints на пакет из всего дерева зависимостей
2. Найти максимальную версию, удовлетворяющую всем
3. Если невозможно — ошибка компиляции:

```
error: version conflict for @myco/utils
  @myco/db@1.0.0 requires @myco/utils ^2.0.0
  @myco/http@1.0.0 requires @myco/utils ^1.0.0
  hint: add "overrides" to tsc.package.json to force a version
```

Поле `overrides` — принудительная версия при неразрешимом конфликте:

```json
{
  "overrides": {
    "@myco/utils": "2.1.0"
  }
}
```

**Детали:**
- Применяется ко всем транзитивным зависимостям (не только прямым)
- Имеет приоритет над всеми constraints
- Использовать как последний resort — может сломать несовместимые версии

## Структура lock-файла

`tsc.package.lock` фиксирует точные версии для воспроизводимой установки:

```json
{
  "version": 1,
  "packages": {
    "mylib": {
      "version": "1.2.3",
      "source": "registry"
    },
    "greetlib": {
      "version": "2.0.0",
      "source": "local"
    },
    "mylib-git": {
      "version": "git",
      "source": "git+https://github.com/example/mylib"
    }
  }
}
```

Поле `source` фиксирует происхождение пакета: `registry` (по имени из реестра), `local` (из `.tspkg`-архива) или git-URL (тогда `version` — literal `git`, точный коммит появится с реализацией реестра). Поле опционально: записи, созданные bare-`install`/`update` (резолв из манифеста), считаются registry-пакетами и пишутся без `source`.

Lock-файл коммитится в репозиторий. `tsclang install` с существующим lock-файлом переустанавливает точные зафиксированные версии; предупреждение `out of date` при сборке срабатывает, когда версия в lock перестаёт удовлетворять constraint манифеста.

Поля `resolved` (URL архива) и `integrity` (sha256 архива) пишутся для установок из реестра (`platform install`); там же живёт `platform` — снапшоты владения записями манифеста (см. «Подключение к проекту»). Для mock-установок (`tsclang install <имя>` из MOCK_REGISTRY) поля не пишутся.

## Кеш

Глобальный кеш `~/.tsclang/cache/` — дедупликация между проектами:

```
~/.tsclang/cache/
  @tsc/sqlite3@1.0.0/
    source/
      index.d.tsc
      tsc.package.json
    build/
      desktop/
        include/  sqlite3.h
        lib/      libsqlite3.a
      avr-atmega328p/
        include/
        lib/
      arm-cortex-m4/
        include/
        lib/
    .tsc-build-info.json
```

Одна версия библиотеки — отдельные сборки под каждый таргет.

**Инвалидация кеша** — пересборка если:

| Условие | Действие |
|---------|----------|
| Исходник изменён | Перекомпилировать |
| `tscVersion` компилятора изменился | Перекомпилировать всё |
| `target` / `mcu` изменился | Перекомпилировать под новый таргет |
| `cflags` изменены | Перекомпилировать |

То же правило действует для текущего инкрементального кеша компиляции (плоские
`~/.tsclang/cache/<hash>.json`): ключ = sha256(версия компилятора + исходник +
префикс модуля + ключи зависимостей), поэтому смена версии tsclang инвалидирует
все записи — переиспользование C-вывода старой версии исключено (#249); версия
распространяется транзитивно через ключи зависимостей. `--no-cache` обходит кеш
для одного запуска.

`.tsc-build-info.json`:
```json
{
  "compilerVersion": "0.1.0",
  "target": "avr",
  "mcu": "atmega328p",
  "cflags": ["-Os", "-mmcu=atmega328p"],
  "builtAt": "2024-03-25T12:00:00Z",
  "sourcesHash": "sha256:xyz789..."
}
```

