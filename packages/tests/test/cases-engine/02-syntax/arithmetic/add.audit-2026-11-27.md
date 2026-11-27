# Отчёт повторного аудита — пилот бинарного `+` и движок test-engine

> **Дата:** 2026-11-27
> **Репозиторий:** `tsclang`, ветка `develop`, HEAD `2f6f0a9a` плюс незакоммиченное рабочее
> дерево (реализация #309, CLI-раннер, правки спецификации).
> **Связанные задачи:** #207 (test-engine v2), #309 (settings-слой + CLI-раннер), #292 (E128).
> **Характер:** снимок состояния. Ссылки на строки актуальны для файлов с хешами из
> Приложения В; после изменения файлов аудит нужно повторить.
> **Метод:** чтение документов и кода, исполнение тестов, пробы компилятора и
> TypeScript-арбитра. Файлы проекта в ходе аудита не изменялись.

## 1. Резюме

С прошлого аудита (2026-11-26, CONTRACT v1.3 / `add.plan.md` ред. 3) состояние существенно
изменилось:

- документы перешли на **CONTRACT v1.6** и **`add.plan.md` ред. 7**;
- стадии S1–S6 отменены решением пользователя, введена единая дверь запуска — CLI-раннер
  `pnpm test:engine`;
- шаг 1 плана (`#309`) реализован в рабочем дереве: `settings.ts`, `operand-matrix.ts`,
  `cli.ts`, изменения `engine.ts` и `matrix.ts`;
- в `03-null.md` добавлен раздел «Операции с null» (П3-дивергенции D1/D2);
- `add.refactor.plan.md` обновлён до ред. 2.

**Вердикт.** Документальная часть заметно продвинулась: половина прошлого отчёта закрыта,
единообразие «один раннер — полный manifest» выдержано в CONTRACT, плане, README и CLI.
Но писать `add.cases.ts` рано. В реализации `#309` есть два блокера, один из которых даёт
**ложное зелёное «покрытие wasm32»**, и один документальный блокер в DoD-инвариантах.

Ключевые числа:

| Проверка | Результат |
|---|---|
| Самотесты движка (`pnpm test:engine:lib`) | 223 passed, 0 failed, 5 xfailed, 2 xpassed, 230 total, exit 0 |
| Типы test-engine | OK |
| spec `02-formatting` через раннер | 52p / 0f / 8xf (60), exit 0 |
| spec `02-variables` через раннер | **279p / 1f / 3xf (283), exit 1** — красный baseline, не связан с раннером |
| spec `03-types` через раннер | 201p / 0f (201), exit 0 |
| Найдено | 3 блокера, 12 высоких, 12 средних, 3 низких |

Что делать в первую очередь:

1. Починить выбор бекенда в `contract()` (B1) — сейчас wasm32 «проходит» нативно.
2. Экспортировать `sets` / `settings` / `contract` / `operandMatrix` из пакета (B2).
3. Принять модель «случай ≠ исполнение» и убрать запрет на повтор `executionKey` (B3).
4. Снять противоречия между `add.plan.md` и новым разделом `03-null.md` (H6).
5. Зарегистрировать найденные фактами баги компилятора отдельными findings (раздел 7).

## 2. Объекты аудита

| Файл | Редакция / состояние | Строк | sha256 (префикс) |
|---|---|---:|---|
| `packages/tests/test/cases-engine/CONTRACT.md` | v1.6 | 642 | `0ba70ff032ea5a03` |
| `packages/tests/test/cases-engine/README.md` | актуальная | 228 | `5948730c3f32a61f` |
| `packages/tests/test/cases-engine/02-syntax/arithmetic/add.plan.md` | ред. 7 | 560 | `b397d620f1e0e8bf` |
| `packages/tests/test/cases-engine/02-syntax/arithmetic/add.refactor.plan.md` | ред. 2 | 777 | `e23453bea9bd5470` |
| `packages/test-engine/src/settings.ts` | новый (#309) | 191 | `ec4a5d84850e199f` |
| `packages/test-engine/src/operand-matrix.ts` | новый (#309) | 68 | `e7e134cdd4ee6b60` |
| `packages/test-engine/src/cli.ts` | новый (#309) | 189 | `04e3fccf72ce7fe6` |
| `packages/test-engine/src/engine.ts` | изменён | 940 | `a8ebe05434bc5f00` |
| `packages/test-engine/src/matrix.ts` | изменён | 224 | `c0bc3bec969fc7ac` |
| `packages/test-engine/package.json` | изменён | 24 | `9b634d045f5aebe6` |
| `packages/spec/spec/03-types/03-null.md` | изменён | 211 | `00203b7a6fcd8bf8` |
| `packages/spec/spec/03-types/03-numbers.md` | без изменений в дереве | 423 | `f3b950bcb841beb0` |
| `CONTEXT.md` | изменён | 419 | `dfa3b6bd297c7d24` |

Дополнительно прочитаны: диффы `.github/workflows/ci.yml`, `AGENTS.md`,
`packages/test-engine/README.md`, `packages/spec/spec/16-tooling/16-compiler.md`, семи
удалённых `run.ts`; исходники бекендов (`compilers/avr-gcc.ts`, `compilers/wasm.ts`,
`compilers/utils.ts`); `codegen/expr/dispatch.ts`, `codegen/types/infer.ts`,
`compiler/codegen.ts`; самотесты `settings.test.ts`, `operand-matrix.test.ts`,
`cli.test.ts`, `filters.test.ts`, `run-path.test.ts`.

## 3. Метод и ограничения

Выполнено:

- полное чтение документов и новых исходников, `git diff` изменённых трекаемых файлов;
- исполнение самотестов движка и трёх spec-фаз через новый раннер;
- проверка guard'ов раннера на временных фикстурах (удалены после проверки;
  `git status` до и после совпадает);
- TypeScript 6.0.3 compiler API in-memory (strict, noEmit) для смешанных категорий;
- пробы компилятора через программный API движка (`compile()` / `run()`).

Не выполнялось и не проверялось:

- правки файлов проекта, коммиты, push, комментарии в issues;
- полная матрица `add`, legacy runner, CI;
- spec-сьюты `13-build/cli`, `13-build/platform`, `00-intro/book` через раннер (требуют
  `pnpm build`; их миграция подтверждена только статически — удалённые `run.ts` содержали
  лишь списки импортов);
- dry-run manifest: генератор ещё не написан, оценка масштаба в H4 — прикидка, не счётчик;
- причина сбоя wasm-бекенда на машине аудита (M11).

## 4. Журнал проверок

| # | Действие | Результат |
|---|---|---|
| 1 | `pnpm test:engine:lib` | 223 passed, 0 failed, 5 xfailed, 2 xpassed, 230 total, 20 file(s), exit 0 |
| 2 | `pnpm --filter @tsclang/test-engine typecheck` | exit 0 |
| 3 | `pnpm test:engine packages/tests/test/spec/02-syntax/02-formatting` | 52p / 0f / 8xf, 60 total, exit 0 |
| 4 | `pnpm test:engine packages/tests/test/spec/02-syntax/02-variables` | 279p / 1f / 3xf, 283 total, exit 1 (M1) |
| 5 | `pnpm test:engine packages/tests/test/spec/03-types` | 201p / 0f, 201 total, exit 0 |
| 6 | `pnpm tsx packages/test-engine/test/filters.test.ts` (прямой запуск) | exit 1, сообщение guard'а — корректно |
| 7 | `pnpm test:engine` без аргументов | exit 1: в `cases-engine/` пока нет тестов — корректно |
| 8 | Namespace-импорт `@tsclang/test-engine` и `/matrix` из `cases-engine/` | `sets`, `settings`, `contract`, `operandMatrix` отсутствуют (B2) |
| 9 | `run()` с опциями `contract()` для avr / wasm / wasm32 | B1: два CompileError от десктопного gcc, wasm32 нативно `OK "5"` |
| 10 | Временный фикстур с `test.only` + падающим тестом в `cases-engine/` | `1 passed, 1 skipped`, exit 0 (H5) |
| 11 | `runSuite` + `contract()` на `nes` (без бекенда) | повтор значения оси → 2 теста с одним именем; обратный порядок strict → 2 разных ID; дубль правила принят (M12) |
| 12 | Замер `isAvailable()` | AVR ≈ 395 мс/вызов, wasm ≈ 57 мс/вызов, без кэша (H4) |
| 13 | TypeScript 6.0.3, 39 конструкций | Приложение Б |
| 14 | Пробы компилятора | раздел 7 |

## 5. Сводка находок

| ID | Приоритет | Суть | Связь с прошлым отчётом |
|---|---|---|---|
| B1 | блокер | `contract()` исполняет не-desktop таргеты десктопным бекендом; wasm32 — ложное зелёное | новое |
| B2 | блокер | `sets`/`settings`/`contract`/`operandMatrix` не экспортированы из пакета | A09 |
| B3 | блокер | DoD «0 дублей executionKey» противоречит модели переисполнений | A01, A12 |
| H1 | высокий | в `contract()` нет обязательного compile-fallback | A13 |
| H2 | высокий | `EtalonResult` не выражает эталоны контракта; «API готов» преждевременно | A09 |
| H3 | высокий | неявный `defaultNumber: "i32"` подменяет профиль | новое |
| H4 | высокий | слой не рассчитан на заявленный масштаб (материализация, пробы на точку) | новое |
| H5 | высокий | `test.only` даёт зелёный частичный прогон; причины skip не различимы | новое |
| H6 | высокий | `add.plan.md` ↔ `03-null.md`: четыре противоречия | A06 |
| H7 | высокий | `unknown` выпал из модели классов операндов | новое |
| H8 | высокий | границы `Number.*`: неверные имена в F014, четыре бага компилятора | A10 |
| H9 | высокий | семантика MIN для float не определена; operand-matrix не покрывает §3.3 | A04, A10 |
| H10 | высокий | нет независимого expected universe и mutation-тестов | A08 |
| H11 | высокий | не описано порождение out-of-range литералов при «render видит только names» | A10 |
| H12 | высокий | найдены факты компилятора без строк в findings | A02 |
| M1 | средний | красный baseline spec-сьюта `02-variables` (E128) | новое |
| M2 | средний | `compile()` и `run()` бросают разные ошибки на один TSC-сбой | новое |
| M3 | средний | `add.refactor.plan.md` ред. 2 противоречит сам себе | — |
| M4 | средний | противоречия в README корпуса | A15 |
| M5 | средний | остатки в CONTRACT (§8.6, канонический пример) | A14 |
| M6 | средний | `CONTEXT.md`: устаревшие абзацы и счётчик | — |
| M7 | средний | CI не типизирует test-engine | — |
| M8 | средний | `executionKey` без бекенда/профиля | A11 |
| M9 | средний | A04/A05 открыты; формула guard не учитывает strict | A04, A05 |
| M10 | средний | D1 без ссылки на решение; «enum:number → индекс» неточно | — |
| M11 | средний | wasm-бекенд на машине аудита — не классифицировано | — |
| M12 | средний | идентичность точек: strict не канонизируется, дубликаты ID принимаются | A01 |
| L1–L3 | низкий | устаревшие комментарии, пропуск `fixtures`, определение пути по суффиксу | — |

## 6. Findings

### 6.1 Блокеры

#### B1. `contract()` исполняет не-desktop таргеты десктопным бекендом

- **Место:** `packages/test-engine/src/settings.ts:179`, `packages/test-engine/src/engine.ts:254-256`,
  `packages/test-engine/src/settings.ts:124-136`.
- **Доказательство:** `settings.ts:179` вызывает `run(src, { target, strict, defaultNumber })`
  без `compiler`; бекенд выбирается как `opts?.compiler ?? getDefaultCompiler()`
  (`engine.ts:254`), то есть десктопный. Доступность при этом проверяется по
  `platformMatrix.targetBackends` (`settings.ts:124-136`) — гейт и исполнение смотрят на
  разные бекенды. Измерено ровно теми опциями, которые передаёт `contract()`:

  | target | результат |
  |---|---|
  | `avr` | `CompileError: gcc exited 1 … macro names must be identifiers` (десктопный gcc) |
  | `wasm` | `CompileError` от десктопного gcc на `runtime_wasm.h` |
  | `wasm32` | **`OK "5"` — скомпилировано и исполнено нативно**, emcc не участвует |
  | `avr` + `compiler: "avr-gcc"` | `OK "5"` |

- **Влияние:** AVR/wasm-срезы тира 1 красные с обманчивой диагностикой; wasm32-срез —
  ложное зелёное: точки «проходят», не касаясь wasm-рантайма.
- **Рекомендация:** резолвить `compiler` из `platformMatrix.targetBackends` в `contract()`
  (или давать `run()` выводить бекенд из target). Добавить self-test, который падает, если
  для таргета тира 1 выбран десктопный бекенд.

#### B2. API settings-слоя не экспортировано из пакета

- **Место:** `packages/test-engine/package.json:7-11`,
  `packages/tests/test/cases-engine/CONTRACT.md:338`,
  `packages/tests/test/cases-engine/README.md:86-89`.
- **Доказательство:** экспортированы только `.`, `./compilers`, `./matrix`. Канонический
  пример CONTRACT (`import { sets, settings, contract } from "@tsclang/test-engine"`)
  нерабочий. Проверено из `cases-engine/`: `sets`, `settings`, `contract`, `operandMatrix`
  отсутствуют и в корневом экспорте, и в `/matrix`. Самотесты зелёны, потому что импортируют
  `../src/settings.ts` по относительному пути.
- **Влияние:** сьют пилота невозможно написать так, как предписывает CONTRACT; заявление
  README «экспорт `/matrix`, `operandMatrix`» не соответствует факту.
- **Рекомендация:** реэкспортировать `sets`/`settings`/`contract` из корня пакета и
  `operandMatrix` — из `/matrix` (или отдельным субпутём); добавить self-test уровня
  потребителя (импорт по имени пакета из `cases-engine/`).

#### B3. Запрет повторов `executionKey` противоречит модели переисполнений

- **Место:** `packages/tests/test/cases-engine/CONTRACT.md:626-628`,
  `packages/tests/test/cases-engine/02-syntax/arithmetic/add.plan.md:310`.
- **Доказательство:** DoD требует ноль дублей `executionKey
  (sourceHash, defaultNumber, strictSet, target, observation)`. Одновременно:
  - `CONTRACT.md:83-85`, `CONTRACT.md:412-414`, `add.plan.md:515-516` — L5–L7 добавляют
    ассерты к уже порождённым точкам вместо второго запуска;
  - `N = |{ executionKey(c) | … }|` (`add.plan.md:451`) имеет смысл только при повторах ключа;
  - инварианты L8 (`add.plan.md:420-423`) сравнивают результаты разных случаев.
- **Влияние:** dry-run либо отвергнет запроектированное переиспользование, либо заставит
  искусственно различать source; при дедупликации теряются логические случаи.
- **Рекомендация:** уникален `caseId`; `executionKey` может повторяться; manifest хранит
  `executionKey → { caseId[], layers[], assertions[] }`; отдельные счётчики `caseCount` и
  `executionCount`. Плюс: соответствует §4 и даёт честные счётчики. Минус: раннер должен
  уметь выполнять много ассертов на одно исполнение. Альтернатива — запретить повторы:
  проще для раннера, но противоречит контракту и вынуждает искусственно различать source.

### 6.2 Высокий приоритет

#### H1. В `contract()` нет обязательного compile-fallback

- **Место:** `packages/test-engine/src/settings.ts:174-176`,
  `packages/tests/test/cases-engine/CONTRACT.md:138-140`,
  `packages/tests/test/cases-engine/README.md:145-151`.
- **Доказательство:** недоступный таргет → только `test.skip`. Fallback показан в README
  лишь как ручной пример; слой, которым будет порождена вся платформенная матрица, его
  не умеет.
- **Рекомендация:** объявлять compile-fallback в декларации контракта для каждой run-точки
  (например, обязательным полем `fallback`), регистрировать его безусловно.

#### H2. `EtalonResult` не выражает эталоны контракта

- **Место:** `packages/test-engine/src/settings.ts:42-44`, `:178-184`,
  `packages/test-engine/src/engine.ts:536-539`, `:245-252`, `:564`,
  `packages/tests/test/cases-engine/02-syntax/arithmetic/add.plan.md:530`,
  `packages/tests/test/cases-engine/README.md:108-111`.
- **Доказательство:**
  - `EtalonResult` — только `run` со stdout или `error` с **необязательным** фрагментом;
    нет compile-only/C-snapshot, точного E-кода, нескольких ассертов на точку,
    `assignment`/`comparison`;
  - при пустом фрагменте проходит любая `TscCompilationError` (`engine.ts:536-539`), а
    `run()` заворачивает в `TscCompilationError` вообще любое исключение `compileTsc`
    (`engine.ts:245-252`) — внутренний сбой компилятора удовлетворит эталон «error»;
  - structured C-snapshot не реализован: `toMatchC(expected?: string)` сравнивает весь C,
    хотя README объявляет его «по умолчанию».
- **Влияние:** выход шага 1 «API готов для сьюта `add`» (`add.plan.md:530`) не достигнут.
- **Рекомендация:** discriminated union с обязательными `code` + `fragment`; виды
  `compile-only`, `snapshot { aspect }`, `assertions[]`; внутренние исключения компилятора
  — отдельный класс, не удовлетворяющий эталон.

#### H3. Неявный `defaultNumber: "i32"` подменяет профиль

- **Место:** `packages/test-engine/src/settings.ts:16`, `:91`, `:179`,
  `packages/test-engine/src/engine.ts:200`, `packages/compiler/src/compiler/codegen.ts:45`.
- **Доказательство:** если ось не объявлена, движок явно передаёт `i32` для всех таргетов.
  Десктопный дефолт компилятора — `f64`, профиль AVR — `i16`; нигде в CONTRACT, README и
  спеке это не документировано. Измерено: `console.log(1.5)` без settings →
  `tsc_dtoa((double)(1.5))`; с `i32` → `printf("%d\n", 1.5)` и **печать `0`**.
- **Рекомендация:** сделать все три оси обязательными для генераторных сьютов (плюс: нет
  скрытых семантик; минус: многословнее) либо не передавать необъявленную ось и задокументировать
  это как «дефолт профиля».

#### H4. Слой не рассчитан на заявленный масштаб

- **Место:** `packages/test-engine/src/settings.ts:147-158`, `:162-190`, `:174`;
  `packages/test-engine/src/compilers/avr-gcc.ts:56-61`, `compilers/wasm.ts:32-34`,
  `compilers/utils.ts:23-32`.
- **Доказательство:** весь декартов продукт материализуется (`settings.ts:147-158`), на
  каждую точку создаётся `test()` и вычисляется эталон **на регистрации** (`:172-173`);
  dry-run/manifest-режима нет. Доступность тулчейна проверяется на каждую точку (`:174`),
  а `isAvailable()` у AVR и wasm не кэшируется. Измерено: AVR ≈ 395 мс/точка, wasm ≈
  57 мс/точка ещё до первого теста; десктопная точка ≈ 1 c (20 точек за 19.9 c). По формуле
  `add.plan.md:454-456` только L1 даёт ≈2·10⁸ точек (прикидка аудитора, не счётчик).
- **Влияние:** на объёме пилота регистрация не завершится; шардинг по manifest-range
  (CONTRACT §6.1, п. 5) в такой модели невозможен.
- **Рекомендация:** ленивая генерация точек; отдельный генератор manifest (JSONL-поток),
  из которого раннер берёт диапазон; кэш доступности бекендов на процесс.

#### H5. `test.only` даёт зелёный частичный прогон; причины skip не различимы

- **Место:** `packages/test-engine/src/engine.ts:679-682`, `:884`, `:85-86`,
  `packages/test-engine/src/cli.ts:163-174`,
  `packages/tests/test/cases-engine/CONTRACT.md:641-642`.
- **Доказательство:** проверено в `cases-engine/`: `test.only` + падающий тест →
  `1 passed, 1 skipped`, **exit 0**. `TestResult.skipped` — булево: фильтр, only и
  отсутствие тулчейна в сводке неразличимы.
- **Влияние:** забытый `.only` в «единственной двери» молча превращает полный прогон в
  частичный; метрика «0 скипов в CI тира 1» непроверяема.
- **Рекомендация:** раннер отклоняет `onlyMode` (или падает под CI); `skipReason:
  'filter' | 'only' | 'toolchain' | 'explicit'` в результате.

#### H6. `add.plan.md` ↔ раздел «Операции с null»: четыре противоречия

- **(a) `null - 1`.** `add.plan.md:98`, `:115` — compile error;
  `packages/spec/spec/03-types/03-null.md:172-174` относит `- * / %` к ядру с fold в `0`;
  `add.plan.md:503` сам говорит `/null ≡ /0`.
- **(b) Объём D2.** Optional исключён (`add.plan.md:38-44`, `:136-140`, `:517-519`), но есть
  в таблице эталонов и дивергенций (`:116`, `:130`), а спека ждёт проверки планом `add`
  (`03-null.md:158-159`). Утверждение «03-null.md определяет только представление и
  присваивание» (`add.plan.md:42-43`) устарело.
- **(c) `no-mixed-arith`.** Спека ссылается на него как на существующий
  (`03-null.md:210-212`); в `packages/shared/src/strict-rules.ts:1-16` его нет, в плане он
  «предлагается» (`add.plan.md:152`).
- **(d) Спека опережает реализацию.** Факты (раздел 7): `"s" + null` → C не компилируется;
  nullable-операнд → неверный C `x + 1.value`; `null + 5` → `NULL + 5`. По AGENTS спека
  должна соответствовать реализации до коммита.
- **Рекомендация:** по D2 включить в `add` только негативы без сужения типа (compile-only,
  дёшево):
  они сейчас порождают битый C. Ветки с `??`/narrowing оставить плану nullable. Это шире
  текущего домена, но соответствует §2.4 «выразимый негатив — тест, не пропуск». Строку 115
  привести к спеке; ссылку на `no-mixed-arith` сделать условной до принятия ADD-F012.

#### H7. `unknown` выпал из модели классов

- **Место:** `add.plan.md:89-94` (таблица классов), `:136-137` (домен включает any/unknown).
- **Доказательство:** TS 6.0.3: `u + n` → TS18046, но `"s" + u` и `u + "s"` → **OK**.
  TSClang: `"s" + u` → `E120` (нельзя применить `+` к `unknown`).
- **Рекомендация:** добавить класс `unknown` (арифметика — error, конкатенация — решение
  П2/П3: поддержать с ToString либо оформить осознанное расхождение).

#### H8. Границы `Number.*`

- **Место:** `add.plan.md:504` (ADD-F014), `:355-357`;
  `packages/compiler/src/compiler/codegen/expr/dispatch.ts:174-179`, `:181-220`;
  `packages/compiler/src/compiler/codegen/types/infer.ts:78-93`;
  `packages/spec/spec/03-types/03-numbers.md:395-396`.
- **Доказательство:**

  | Конструкция | Факт |
  |---|---|
  | `Number.MAX_USIZE`, `MIN_ISIZE` — имена из ADD-F014 | `E419 … is not a known constant`; реализация: `USIZE_MAX`, `ISIZE_MIN/MAX` |
  | `const a: usize = Number.USIZE_MAX` | **E100** cannot implicitly convert i32 to usize — нет inference |
  | `const a = Number.F32_MAX` | `const int32_t a = FLT_MAX;` → печатает `-2147483648` |
  | `Number.D8_MAX + 0` | `const double a = 1.27 + 0;` — double вместо decimal |
  | `Number.MAX_VALUE` при `defaultNumber = i16` | печатает `32767`; спека — `DBL_MAX` |

  Дополнительно: `03-numbers.md:396` даёт для `DBL_MIN` значение «~5e-324» (на деле
  ~2.2e-308); алиасы `Number.MAX`/`Number.MIN` в спеке отсутствуют.
- **Поправка к предыдущему ответу аудитора:** ранее утверждалось, что
  `const c: usize = Number.USIZE_MAX` «корректно может использоваться» (по чтению кодогена).
  Фактически — E100. То же неверное имя `Number.MAX_USIZE` осталось в
  `add.refactor.plan.md:297`.
- **Рекомендация:** исправить имена в ADD-F014 и refactor-плане; «недостающие константы»
  переформулировать как «недокументированные в спеке и сломанные в inference»; завести
  отдельные F-A на четыре строки таблицы и F-B на `MAX_VALUE`/`MIN_VALUE`.

#### H9. Семантика MIN для float не определена; operand-matrix не покрывает §3.3

- **Место:** `packages/tests/test/cases-engine/CONTRACT.md:213`, `add.plan.md:192`,
  `:354-358`, `packages/test-engine/src/operand-matrix.ts:33-64`.
- **Доказательство:** CONTRACT требует MIN/MAX/MIN−1/MAX+1 для каждого типа, а
  `add.plan.md:355-356` — «эталон не зависит от записи». Но `Number.F32_MIN` = `FLT_MIN`
  (наименьшее положительное), а не −`FLT_MAX`. В `operand-matrix.ts:49-55` у float нет
  MIN/MAX, у `char` нет MAX, MIN−1/MAX+1 отсутствуют для всех типов.
- **Рекомендация:** явные дескрипторы значений `lowest` / `minPositive` / `max` /
  `belowMin` / `aboveMax` вместо обобщённого «MIN».

#### H10. Нет независимой проверки полноты

- **Место:** `add.plan.md:532`, `packages/tests/test/cases-engine/CONTRACT.md:459-461`.
- **Доказательство:** dry-run по-прежнему сам подтверждает собственную полноту; expected
  universe, двусторонний diff и mutation-тесты не описаны.
- **Рекомендация:** как в шаге 7 `add.refactor.plan.md`: отдельный модуль universe без
  импорта генератора, двусторонний diff, mutation-набор, сверка объединения шардов.

#### H11. Порождение out-of-range литералов не описано

- **Место:** `packages/tests/test/cases-engine/CONTRACT.md:374-377`, `add.plan.md:358`,
  `:504`.
- **Доказательство:** ADD-F014 требует «конкретные литералы» для `MAX+1`/`MIN−1`, но для
  `usize`/`isize`/`number` текст литерала зависит от target/defaultNumber, а «render видит
  только names».
- **Рекомендация:** ось литералов-кандидатов в names (все граничные кандидаты для типа) +
  классификация эталоном по профилю: 65536 для `usize` — ошибка на AVR и валидное значение
  на wasm32/desktop. Не требует изменения engine; «correlated variants» из refactor-плана
  (шаг 4.2) в этом случае избыточны.

#### H12. Факты компилятора без строк в findings

- `SE.A + 1` и `1 + SE.A` печатают `1` вместо конкатенации; план обещает success
  (`add.plan.md:113`), строка findings для string enum отсутствует (ADD-F003 — только
  numeric enum).
- Float-литерал при целочисленном дефолте на FPU-таргете → `(int)1.5` / `%d`; правило в
  спеке не описано (`03-numbers.md:113-129` покрывает только `fpu:false`), findings нет.
- **Рекомендация:** завести F-A/F-C строки с воспроизведениями из раздела 7.

### 6.3 Средний приоритет

#### M1. Красный baseline spec-сьюта `02-variables`

- **Место:** `packages/tests/test/spec/02-syntax/02-variables/var-kinds.test.ts:25`.
- **Доказательство:** «let — можно передавать как Mut<T>» падает с `E128 Ref/Mut cannot be
  applied to primitive 'i32'` (#292, коммит `ef8d282a`). Тест и компилятор в рабочем дереве
  не менялись — сбой не связан с миграцией на раннер. Шаг CI «02-syntax suites» красный.
- **Рекомендация:** решить, что является контрактом (запрет E128 или легальность `Mut<i32>`),
  и привести тест/компилятор в соответствие.

#### M2. `compile()` и `run()` бросают разные ошибки на один TSC-сбой

- **Место:** `packages/test-engine/src/engine.ts:323-329` (compile), `:245-252` (run).
- **Доказательство:** `compile()` пробрасывает голый `Error: compilation failed`
  (диагностики — только в `e.errors`), `run()` — `TscCompilationError` с кодом в сообщении.
- **Рекомендация:** единая обёртка ошибок для обоих входов.

#### M3. `add.refactor.plan.md` ред. 2 противоречит сам себе

- **Место:** `add.refactor.plan.md:6` против `:9-16`; стадии и удалённый `run.ts` остались
  в `:28`, `:35`, `:156`, `:346`, `:404`, `:434`, `:457-487`, `:577`, `:617-659`, `:704`,
  `:730`, `:766`, `:771-772`; «добавить ADD-F011» (`:184-187`) уже сделано.
- **Рекомендация:** ред. 3 — убрать стадии, отметить выполненное (#309), заменить шаг 4.2
  на ось литералов-кандидатов (H11), добавить находки этого отчёта.

#### M4. Противоречия в README корпуса

- **Место:** `packages/tests/test/cases-engine/README.md:209-216` против
  `CONTRACT.md:594-599` и `add.plan.md:533-534`: «#207 сразу после пилота», тогда как
  параллелизм нужен **до** полного прогона.
- `README.md:9-14` «без GitHub-issue» против AGENTS и `CONTRACT.md:445-450`.
- `README.md:99` («[F] — byte-exact») против `README.md:108-111` («структурированные по
  умолчанию»); последние не реализованы (H2).

#### M5. Остатки в CONTRACT

- **Место:** `CONTRACT.md:580` (§8.6 всё ещё называет «факт» арбитром) против `:37-48`.
- `CONTRACT.md:341-347`: канонический пример с одной осью `form` не выражает требуемые 3×3
  упорядоченных пар (`add.plan.md:190`).

#### M6. `CONTEXT.md`: устаревшие абзацы и счётчик

- **Место:** `CONTEXT.md:121`, `:132`, `:187`, `:226`, `:240` — инструкции про `run.ts` и
  `printSummary()` рядом с новым абзацем `:117`.
- `CONTEXT.md:115` — счётчик `217p/0f/5xf/2xp (224)` против фактических `223p/230`.
- **Рекомендация:** заменить устаревшее (AGENTS: «обновлять = заменять, не накапливать»).

#### M7. CI не типизирует test-engine

- **Место:** `package.json:12`, `.github/workflows/ci.yml:53`.
- **Доказательство:** корневой `typecheck` — только `@tsclang/compiler`; новый типизированный
  API (`settings.ts`, `cli.ts`) в CI не проверяется (`tsc --noEmit` пакета локально проходит).

#### M8. `executionKey` без бекенда/профиля

- **Место:** `CONTRACT.md:626-627`, `add.plan.md:452`.
- **Доказательство:** ключ не содержит resolved backend/profile; после B1 это не
  теоретическая дыра: одна и та же пара (target, source) исполнена разными бекендами.

#### M9. A04/A05 открыты; формула guard не учитывает strict

- `add.plan.md:192`, `:250-253`, `:454-455`: `V(A,B,FA,FB)` не определён как произведение
  `V(A,FA) × V(B,FB)`; домен `R`, набор предикатов и snapshot-aspects не перечислены.
- `add.plan.md:194` (guard зависит от strict) против `:455`, `:459-460` (`|G(A,B)|`).

#### M10. D1 без ссылки на решение; «enum:number → индекс» неточно

- `03-null.md:179-182`: `"s" + null` → `"s"` вместо JS `"snull"` для TS-легального кода —
  расходится с runtime JS; нужна явная ссылка на решение пользователя (issue).
- `add.plan.md:100-101`: для numeric enum печатается значение, а не «индекс» (для
  `enum E { A = 5 }` это `5`).

#### M11. wasm-бекенд на машине аудита — не классифицировано

- С явным `compiler: "wasm"`: `CompileError: wasm exited 1 … call to undeclared function
  'tsc_dtoa'`. Похоже на окружение/версию emcc; требуется отдельная проверка до
  локального прогона wasm-среза.

#### M12. Идентичность точек: strict не канонизируется, дубликаты ID принимаются

- **Место:** `packages/test-engine/src/settings.ts:73-81`, `:141-145`,
  `packages/tests/test/cases-engine/CONTRACT.md:390-392`, `:626`.
- **Доказательство** (журнал, п. 11): повтор значения оси → два теста с одним именем;
  `["safe-math","no-any"]` и обратный порядок → два разных ID для одной конфигурации;
  `["safe-math","safe-math"]` принят без ошибки.
- **Влияние:** ID — ключ C-снапшота и часть `executionKey`; неканонический порядок даёт
  лишние исполнения, дубликаты имён — коллизии снапшотов. DoD-проверка «нет дублей ID»
  отложена до dry-run, которого ещё нет.
- **Рекомендация:** сортировать и дедуплицировать strict-набор при нормализации;
  отвергать повторяющиеся значения осей и дубликаты ID при регистрации.

### 6.4 Низкий приоритет

- **L1.** Устаревшие комментарии «Run: … run.ts»: 
  `packages/tests/test/spec/13-build/platform/bundle-e2e.test.ts:6`,
  `packages/tests/test/spec/13-build/cli/cli.test.ts:5`,
  `packages/tests/test/spec/00-intro/book/07-cli.test.ts:10`.
- **L2.** Discovery молча пропускает любую папку `fixtures`
  (`packages/test-engine/src/cli.ts:22-24`, `:92`); сейчас реальных тестов там нет —
  проверено поиском.
- **L3.** `run()` определяет путь по суффиксу `.tsc` (`packages/test-engine/src/engine.ts:209`);
  сгенерированный source, кончающийся на `.tsc`, будет принят за путь.

## 7. Факты компилятора (probe)

Все пробы выполнены через программный API движка; это **факты**, а не эталоны. Эталон
указан по текущему плану/спеке.

| Конструкция | Эталон (план / спека) | Факт |
|---|---|---|
| `console.log(1.5)`, десктоп без defaultNumber | число `1.5` | `tsc_dtoa((double)(1.5))` — корректно |
| то же, `defaultNumber = i32` | правило отсутствует | `printf("%d\n", 1.5)` → печатает **`0`** |
| то же, `defaultNumber = i16` / `u8` | правило отсутствует | `printf("%d\n", (int)1.5)` / `%u` с `(unsigned)1.5` |
| `const a = Number.MAX`, `defaultNumber = i16` | не документировано | `const int32_t a = INT16_MAX;` → `32767` |
| `Number.MAX_VALUE`, `defaultNumber = i16` | `DBL_MAX` (спека) | `const double a = INT16_MAX;` → `32767` |
| `const a = Number.F32_MAX` | f32, `FLT_MAX` | `const int32_t a = FLT_MAX;` → `-2147483648` |
| `Number.D8_MAX + 0` | decimal `1.27` | `const double a = 1.27 + 0;` — double |
| `Number.MAX_USIZE` (имя плана) | — | `E419 … is not a known constant` |
| `const a: usize = Number.USIZE_MAX` | max `usize` | **E100** cannot implicitly convert i32 to usize |
| `const a: isize = Number.ISIZE_MIN` | min `isize` | `const ptrdiff_t a = PTRDIFF_MIN;` — корректно |
| `null + 5` | успех, `5` (П3-D1) | `printf("%d\n", NULL + 5)` — печатает `5` случайно, C некорректен |
| `5 + null` | успех, `5` | `printf("%d\n", 5 + NULL)` |
| `"s" + null`, `null + "s"` | успех, `"s"` (П3-D1) | C не компилируется: `implicit declaration of 'tsc_void___to_string'` |
| `SE.A + 1`, `1 + SE.A` (string enum) | успех, `"a1"` / `"1a"` | `(int)SE_A + 1` / `1 + SE_A` → печатает `1` |
| `let x: i32 \| null = 5; x + 1` | compile error (П3-D2) | C не компилируется: `x + 1.value` |
| `"s" + u` (`u: unknown`) | класс отсутствует; TS — OK | `E120 cannot perform binary operation '+' on type 'unknown'` |
| `u + 1` (`u: unknown`) | класс отсутствует; TS — ошибка | TSC-ошибка (код через `compile()` не форматируется — M2) |

## 8. Статус предыдущего отчёта (A01–A16)

| ID | Суть | Статус на момент аудита |
|---|---|---|
| A01 | дубли `sourceHash` | номинально закрыт (`add.plan.md:310`), но превратился в B3 |
| A02 | string enum + number | закрыт (`add.plan.md:113`), TS подтверждён; факт компилятора сломан (H12) |
| A03 | ось guard | закрыт (`add.plan.md:194`, `:279`, `:455`); нюанс формулы — M9 |
| A04 | продукт значений | открыт (M9) |
| A05 | домены observation | открыт (M9) |
| A06 | optional | отменён решением (optional вне домена `add`), но с противоречием H6(b) |
| A07 | NaN-противоречие спеки | зарегистрирован как ADD-F011 (`add.plan.md:501`), открыт по модели |
| A08 | независимая полнота | открыт (H10) |
| A09 | API prerequisites | реализован `#309` с B1, B2, H1–H5; structured snapshots нет |
| A10 | границы / source correlation | частично: символьные границы и ADD-F014 есть; имена неверные, баги и остаток — H8, H9, H11 |
| A11 | профиль в `executionKey` | открыт (M8) |
| A12 | case ≠ execution | не закрыт; DoD запрещает повтор `executionKey` (B3) |
| A13 | fallback / S6 | стадии отменены пользователем (вопрос S6 снят); fallback есть только в примере README (H1) |
| A14 | факт как арбитр | закрыт в §1.1/§3.1; остаток в §8.6 (M5) |
| A15 | byte-exact C в README | закрыт (`README.md:187-189`); формулировка про `[F]` — M4 |
| A16 | отозванная оценка 43–44 тыс. | закрыт (`README.md:19-21`) |

## 9. Подтверждено корректным

- Единая дверь и guard'ы пустых зелёных: несуществующий путь, пустой discovery, `-t` без
  совпадений (per-value), прямой запуск `.test.ts` — все дают exit 1 с диагностикой.
- Отказ от стадий согласован в CONTRACT, плане, README и CLI (`--stage` отклоняется как
  неизвестный флаг).
- Факт компилятора убран из арбитров §1.1/§3.1; `CONTRACT.md:445-450` требует issues для
  findings.
- ADD-F011–F014 зарегистрированы; TS-строка string enum исправлена и подтверждена.
- `ALL_NUMBER_TYPES` (18) и `DEFAULT_NUMBER_TYPES` (14) разделены корректно.
- Семь удалённых `run.ts` содержали только списки импортов; discovery покрывает те же
  файлы (13 / 18 / 16 / 1 / 1 / 6 + самотесты движка).
- README движка и `16-compiler.md` обновлены под раннер без остатков `printSummary()`.
- `02-formatting` и `03-types` через раннер зелёные; `pnpm --filter @tsclang/test-engine
  typecheck` проходит.
- Файлы проекта в ходе аудита не изменены; `git status` до и после совпадает.

## 10. Рекомендуемый порядок работ

1. **B1, B2, H2, H3, H5, M12** — небольшие фиксы с падающими тестами.
2. **B3** — решение по модели case/execution в CONTRACT и `add.plan.md`.
3. **H6** — снять противоречия null-раздела; зарегистрировать факты раздела 7 отдельными
   findings с воспроизведениями.
4. **M3** — привести `add.refactor.plan.md` к ред. 3.
5. **M1** — закрыть красный baseline `var-kinds.test.ts:25`.
6. Далее — по приоритетам раздела 6; перед dry-run обязательны H4, H10, H11.

## Приложение А. Воспроизведение ключевых находок

Все команды — из корня репозитория, программный API (без `tsclang build`).

**B1 — выбор бекенда:**

```bash
node --import tsx --input-type=module - <<'EOF'
import { run } from './packages/test-engine/src/engine.ts'
const base = { strict: [], defaultNumber: 'i32' }   // то, что передаёт contract()
run('console.log(2 + 3)', { ...base, target: 'wasm32' })          // OK "5" — нативный запуск
run('console.log(2 + 3)', { ...base, target: 'avr' })             // CompileError от десктопного gcc
run('console.log(2 + 3)', { target: 'avr', compiler: 'avr-gcc' }) // OK "5"
EOF
```

**B2 — экспорт (временный файл в `cases-engine/`, удалить после проверки):**

```ts
// packages/tests/test/cases-engine/zz-exports-audit.test.ts
import * as root from "@tsclang/test-engine"
import * as matrix from "@tsclang/test-engine/matrix"
import { test } from "@tsclang/test-engine"
test("exports audit", () => {
  console.log("sets in root:", "sets" in root, "| in matrix:", "sets" in matrix) // false | false
})
```

```bash
pnpm test:engine packages/tests/test/cases-engine/zz-exports-audit.test.ts
```

**H3 — неявный `defaultNumber`:**

```bash
node --import tsx --input-type=module - <<'EOF'
import { run } from './packages/test-engine/src/engine.ts'
console.log(run('console.log(1.5)'))                                                  // "1.5"
console.log(run('console.log(1.5)', { target: 'desktop', strict: [], defaultNumber: 'i32' })) // "0"
EOF
```

**H5 — `test.only` (временный файл в `cases-engine/`):**

```ts
import { test } from "@tsclang/test-engine"
test.only("solo green point", () => {})
test("must-run-or-fail", () => { throw new Error("boom") })
```

```bash
pnpm test:engine packages/tests/test/cases-engine/zz-audit-tmp   # 1 passed, 1 skipped, exit 0
```

**Идентичность точек:**

```bash
node --import tsx --input-type=module - <<'EOF'
import { runSuite } from './packages/test-engine/src/engine.ts'
import { sets, settings, contract } from './packages/test-engine/src/settings.ts'
const ok = () => ({ kind: 'run', stdout: '1' })
const run = (decl) => runSuite(() => contract(decl, { title: 't', render: () => 'console.log(1)', etalon: ok }))
let s = await run(sets({ a: ['x', 'x'] }, settings({ target: ['nes'] })))
console.log(s.total, new Set(s.results.map(r => r.name)).size)                 // 2 1 — два теста с одним именем
s = await run(sets({ a: ['x'] }, settings({ target: ['nes'], strict: [['safe-math', 'no-any'], ['no-any', 'safe-math']] })))
console.log(s.total, new Set(s.results.map(r => r.name)).size)                 // 2 2 — обратный порядок strict = разные ID
EOF
```

## Приложение Б. TypeScript 6.0.3 (strict, noEmit, in-memory)

| Конструкция | Вердикт TS |
|---|---|
| `NE.A + n`, `n + NE.A` | OK |
| `SE.A + n`, `n + SE.A`, `SE.A + SE.A` | OK |
| `SE.A - 1` | TS2362 |
| `null + n`, `n + null`, `null - 1`, `null * 5`, `5 / null`, `null + null` | TS18050 |
| `s + null`, `null + s` | OK |
| `null + true`, `true + null`, `null + {}`, `{} + null`, `null + []`, `[] + null`, `[1,2] + null` | TS18050 |
| `unknown + n`, `n + unknown` | TS18046 |
| `s + unknown`, `unknown + s` | **OK** |
| `any + s`, `NE.A + s`, `s + NE.A`, `SE.A + s`, `s + SE.A`, `NE.A + SE.A`, `SE.A + NE.A` | OK |
| `sn + n`, `n + sn` (`sn: string \| null`) | TS18047 |
| `s + sn`, `sn + s` | OK |
| `n + true` | TS2365 |
| `true + s` | OK |

## Приложение В. Хеши аудируемых файлов

Полные sha256 не приводятся; префиксы — в таблице раздела 2. Для проверки актуальности:

```bash
sha256sum packages/tests/test/cases-engine/CONTRACT.md \
  packages/tests/test/cases-engine/02-syntax/arithmetic/add.plan.md \
  packages/test-engine/src/settings.ts
```

Если префиксы отличаются от указанных в разделе 2 — отчёт устарел и строки-ссылки нужно
перепроверить.
