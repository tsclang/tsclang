# add.refactor.plan — устранение блокеров аудита пилота `+`

> Статус: предложен, 2026-11-26. Это план рефакторинга и remediation, а не
> санкция на полный запуск матрицы или удаление legacy-кейса.
>
> Управляющие документы: `CONTRACT.md` v1.7 и `add.plan.md` редакции 8.
> Трекинг: #207 и отдельные issues для самостоятельных compiler/spec findings.
>
> Редакция 3, 2026-11-27 (арбитраж аудита #313): остаточные упоминания стадий
> S1–S6, `--stage`/`--through`, `stageOf` и рукописного `run.ts` удалены по всему
> плану (аудит M3) — единственный режим исполнения полный manifest одним
> unfiltered прогоном раннера, отладка точки — `-t`-фильтр; шаг 4.2 заменён на
> ось литералов-кандидатов (аудит H11); шаг 1 частично исполнен (#313 — док-синк
> add.plan/CONTRACT/README/03-null); ADD-F011 уже зарегистрирован (add.plan §7);
> учтены находки H6 (null-домен), M9 (формула §6 add.plan), M10.
> Редакция 2, 2026-11-27: приведён под актуальные `CONTRACT.md` v1.6 /
> `add.plan.md` ред. 7. Стадийная механика шагов 8/13/14 (`--stage`/`--through`,
> `TSC_GROUPS`, рукописный `cases-engine/02-syntax/run.ts`) упразднена контрактом
> (§6.1: стадийных селекторов нет и не будет, единственная дверь запуска —
> CLI-раннер `pnpm test:engine <путь> [-t имя]`, guard'ы пустых зелёных);
> исполнение — по модели add.plan §5/§9 (полный manifest + малые findings-циклы).
> Самотесты движка — `pnpm test:engine:lib` (рукописный `test/run.ts` удалён,
> #309 шаг 1).
>
> Цель: устранить все подтверждённые проблемы повторного аудита, сохранив два
> неизменных решения пользователя: полнота важнее скорости и полный упорядоченный
> перебор без equivalence-пропусков.

## 1. Объём и неизменяемые ограничения

### Входит

1. Синхронизация `CONTRACT.md`, `add.plan.md` и `README.md`.
2. Исполняемый TS-арбитр и закрытие противоречий спеки, необходимых для эталона `+`.
3. Декларативный слой `sets/settings/contract`, groups/tags, dry-run manifest,
   structured C-snapshots и package exports.
4. Канонический operand-matrix, включая typed `Number.*` limits и ось
   литералов-кандидатов для configuration-dependent границ (шаг 4.2).
5. Независимый expected universe, двусторонний completeness diff и mutation tests.
6. Чистые `add.cases.ts`, `add.etalon.ts`, `add.test.ts` и self-tests.
7. Детерминированные workers/shards, toolchain status и compile-fallback.
8. Полное исполнение одним unfiltered прогоном раннера с малыми finding-циклами
   (add.plan §5/§9); отладка отдельной точки — `-t`-фильтр.
9. Малые TDD-фиксы компилятора/спеки по воспроизведённым findings.

### Не входит без отдельной санкции

- удаление `packages/tests/test/cases/02-syntax/arithmetic/add/`;
- сокращение матрицы ради runtime;
- массовый рефакторинг legacy runner или legacy corpus;
- полный запуск legacy runner без аргументов;
- реализация остальных арифметических операторов;
- preemptive-xfail или обход воспроизведённого бага.

### Дисциплина изменений

- Каждый шаг — отдельный маленький коммит, сохраняющий тесты зелёными.
- Сначала падающий тест, затем реализация; причина падения фиксируется в issue.
- Изменение поведения языка/compiler/runtime сопровождается правкой
  `packages/spec/spec/` в том же коммите.
- Compiler-фиксы не смешиваются с инфраструктурным коммитом матрицы.
- После значимого архитектурного изменения обновляется `CONTEXT.md` заменой
  устаревшего описания, без накопления истории.
- После каждого коммита обновляется issue: результат, hash, тесты и остаток.
- Push и закрытие issues выполняются по рабочему процессу проекта; удаление L0 —
  только по отдельной санкции пользователя.

## 2. Реестр проблем, которые обязан закрыть план

| ID | Проблема | Нормативный результат |
|---|---|---|
| A01 | Нулевые дубли `sourceHash` несовместимы с повтором source across settings/targets | Уникальны `caseId`; повтор hash разрешён; коллизии проверяются полным source |
| A02 | `string enum + number` ошибочно записан как TS error | TS 6.0.3 strict probe и оба порядка дают success; П3-расхождение оформляется отдельно |
| A03 | `guardContext` отсутствует в осях/`AddCase`/формулах | `unguarded`, `tryCatch`, `throwsMathError` — явная применимая ось всюду |
| A04 | `V(A,B,FA,FB)` не доказывает полный продукт значений | `V(A,FA) × V(B,FB)` с явными applicability-фильтрами |
| A05 | Observation не имеет конечных доменов компонентов | Structured observation с явными `R`, predicates, storage и snapshot aspects |
| A06 | Optional потерян между прозой и canonical axis | `T \| null`, `T?`, present/null/undefined описаны каноническими IDs |
| A07 | Спека противоречит себе о NaN | F-B finding закрыт; одинаковая семантика в спеке, эталоне и тестах |
| A08 | Generator сам подтверждает собственную полноту | Независимый universe, двусторонний diff, mutation и shard-union tests |
| A09 | API v1.3 не выделены в prerequisite | API/exports/groups/tags/snapshots реализованы и протестированы до исполнения матрицы |
| A10 | Границы и source correlation описаны неполно | Valid limits используют typed `Number.*`; out-of-range literals — ось литералов-кандидатов с классификацией эталона по профилю; эталон независимо вычисляет значения по profile |
| A11 | `executionKey` не содержит resolved capability profile | Разные profiles не смешиваются в execution/cache identity |
| A12 | Дедуп исполнений может потерять cases/assertions | `executionKey → caseId[] + layers + assertions`; отдельные case/execution counters |
| A13 | Fallback зависит от среды, S6 допускает двойной прогон | Стабильный manifest; один logical case с compile-fallback status; финал — один полный unfiltered прогон (стадий нет) |
| A14 | Факт компилятора местами назван источником эталона | Факт — только проверяемый объект и доказательство finding |
| A15 | README требует дословного C-match вопреки observation rules | `[R]` сверяет stdout; C — только предметным structured/full snapshot |
| A16 | README содержит отозванные 43–44 тыс. | Только dry-run задаёт числовой объём |

## 3. Целевая архитектура

```text
canonical domain constants
        │
        ├──► independent expected universe ─────────────┐
        │                                                │ two-way diff
        ├──► declarative sets/settings/contract          │
        │          │                                     │
        │          └──► pure case generator ─► manifest ─┘
        │                         │
        │                         ├──► source + sourceHash
        │                         ├──► independent etalon
        │                         ├──► caseId / executionKey / profileHash
        │                         └──► layers + assertions + tags
        │
        └──► engine runner ─► compile/run/observation ─► fact

fact никогда не импортируется генератором эталона и не записывается как ожидание.
```

Разделяются три разных объекта:

1. **Logical case** — одна семантическая точка и все её ассерты.
2. **Physical execution** — один compile/run, который может обслуживать несколько
   logical cases при полном совпадении `executionKey`.
3. **Observation/assertion** — отдельная проверка поверх execution; дедуп execution
   не удаляет и не объединяет молча разные observations.

## 4. Пошаговый план

### Шаг 0 — Зафиксировать baseline и декомпозировать трекинг

**Действия**

1. Использовать #207 как epic; завести/выделить дочерние задачи для:
   - declarative contract API;
   - manifest/completeness/identity;
   - groups/tags/snapshots;
   - operand-matrix и ось литералов-кандидатов;
   - исполнения `add`.
2. Записать в issue текущие версии документов и версию TypeScript из lockfile.
3. Запустить только узкие baseline-проверки:

```bash
pnpm test:engine:lib
pnpm typecheck
pnpm tsx packages/tests/test/runner.ts 02-syntax/arithmetic/add
```

4. Существующий красный baseline не маскировать новыми тестами: завести bug и
   разделить pre-existing failure с failure текущего шага.

**Выход:** зелёный или явно классифицированный baseline, links на issues.

**Закрывает:** организационный prerequisite для A01–A16.

---

### Шаг 1 — Исправить фактические и нормативные противоречия документов

**Действия**

1. В `add.plan.md` исправить TS-строку для string enum: `SE.A + n` и `n + SE.A`
   разрешены TS 6.0.3 strict. Если принимается П3-запрет, он записывается отдельным
   решением, а не как результат TS.
2. В `CONTRACT.md` убрать факт компилятора из иерархии источников эталона и из
   формулы легальности. Оставить факт только объектом сравнения.
3. Переопределить duplicate checks:
   - duplicate `caseId` — ошибка;
   - duplicate `executionKey` — разрешён только при сохранении всех cases/assertions;
   - repeated `sourceHash` — норма;
   - same hash + different source — collision error.
4. Ввести термины `caseCount` и `executionCount`; убрать двусмысленное «общее число
   случаев» там, где подсчитываются физические исполнения.
5. Записать, что финальный DoD — один полный unfiltered прогон раннера
   (стадийных селекторов нет — CONTRACT §6.1).
6. В README удалить 43–44 тыс. и уточнить миграционные ассерты: `[R]` не требует
   byte-exact C, если предмет проверки — только stdout.
7. Обновить ссылки между документами и этим планом.

**Проверки**

- Markdown review против A01, A02, A12–A16.
- Поиск старых формулировок: `43–44`, `спека × П2 × факт`, raw `sourceHash`-дубли,
  отдельный финальный snapshot-run.
- Никаких языковых прогонов этот docs-only шаг не требует сверх baseline.

**Выход:** согласованные CONTRACT/add/README.

**Коммит:** `docs(test-engine): [STABLE] align add audit contracts (#207)`

**Закрывает документально:** A01, A02, A12–A16; фиксирует требования для остальных шагов.

---

### Шаг 2 — Закрыть семантические findings до написания основной матрицы

**Действия**

1. Реализовать исполняемый TS-арбитр через compiler API, strict/noEmit, без записи
   временных исходников. Версия TS попадает в результат.
2. Проверить все заявленные mixed categories в обоих порядках, включая numeric/string
   enum, null, object, array, tuple, any/unknown и optional.
3. Конфликт NaN оформлен finding'ом ADD-F011 (уже зарегистрирован в add.plan §7;
   аудит 2026-11-26 закрыт документально):
   - `03-types/03-null.md`: NaN отсутствует;
   - `03-types/03-numbers.md`: NaN — first-class value.
4. Разрешить ADD-F001…ADD-F011 по П2/П3/спеке. Каждое решение получает точный
   diagnostic code либо success semantics; никаких «возьмём текущий E100».
5. Документировать поддерживаемые typed limits, включая реализованные
   `Number.F32_*`, `Number.F64_*`, decimal, `CHAR_*`, `ISIZE_*`, `USIZE_MAX` и generic
   `Number.MIN/MAX`, если они принимаются каноническим source API для `number`.
6. Добавить focused compiler tests для typed limits в annotated и unannotated
   positions. Отдельно проверить inference platform/float/decimal constants;
   обнаруженный пробел чинить по П6, а не исключать literal×literal.

**TDD для каждого compiler/spec finding**

1. Минимальный `input.tsc` + expected success/out/error.
2. Подтверждение правильной причины падения.
3. Маленький фикс.
4. Focused rerun и релевантная секционная фаза.
5. Спека в том же коммите.

**Выход:** заполненная таблица эталонов и закрытые semantics findings; никаких
«открыто, но генератор уже выбирает ответ».

**Закрывает:** A02, A06, A07 и semantics-часть A10.

---

### Шаг 3 — Ввести каноническую доменную модель `add`

**Действия**

1. Вынести в test-engine константы, без перепечатки в сьютах:
   - numeric/typed/category domains;
   - binding forms;
   - strict rules and canonical strict-set ordering;
   - tier-1 targets;
   - comparison predicates;
   - snapshot aspects.
2. Определить `guardContext = unguarded | tryCatch | throwsMathError` и правила его
   применимости. Все применимые комбинации входят в продукт, ID и формулы.
3. Определить значения как независимые operand domains:

```text
V(A,B,FA,FB) = V(A,FA) × V(B,FB)
```

4. Каждый applicability-фильтр сделать именованным правилом с reason и self-tests.
   Не допускается ручной список «интересных пар» вместо продукта.
5. Определить structured observations:

```text
stdout
assign { resultType, storage: direct | intermediate }
compare { predicate, storage: direct | intermediate }
snapshot { aspect, storage: direct | intermediate }
```

6. Зафиксировать конечный `ASSIGNABILITY_TARGETS`: все применимые widening,
   narrowing, incompatible и optional targets. Положительный assignment не считается
   доказательством inferred type.
7. Зафиксировать все comparison predicates как данные, включая оба синтаксиса
   равенства/неравенства; observation comparison не заменяет собственный план сравнений.
8. Определить optional IDs для `T | null` и `T?`, плюс значения present/null/undefined.
   Синтаксически разные формы не дедуплицируются по семантической эквивалентности.
9. Расширить `AddCase` минимум до:

```text
id, leftType, rightType, leftForm, rightForm,
leftValue, rightValue, guardContext,
defaultNumber, strictSet, target, resolvedProfile,
observation, literalCandidateId,
source, sourceHash, layers[], assertions[], etalon, tags[]
```

10. Обновить формулы объёма всеми осями; ручной числовой итог по-прежнему запрещён.

**Тесты**

- Structural tests, что каждый домен не пуст и не содержит duplicate IDs.
- Каждый фильтр имеет positive и negative examples.
- ID изменяется при изменении любой semantic axis.
- Optional syntax forms остаются различными случаями.

**Выход:** канонические типы/данные и обновлённый `add.plan.md`.

**Закрывает:** A03–A06 и domain-часть A08/A10/A12.

---

### Шаг 4 — Реализовать canonical limits и ось литералов-кандидатов

Этот шаг уточняет, а не отменяет A10.

#### 4.1. Валидные MIN/MAX

Все валидные типизированные границы отображаются в language builtins:

```text
(i32, MIN)   → Number.MIN_I32
(u8, MAX)    → Number.MAX_U8
(usize, MAX) → Number.USIZE_MAX
(isize, MIN) → Number.ISIZE_MIN
(unsigned, MIN) → 0
(number, MIN/MAX) → каноническая defaultNumber-dependent форма
```

`render` остаётся target-independent: C macros разрешают платформенное значение.
Эталон отдельно вычисляет значение через bigint/scaled bigint/Math.fround по
`type + defaultNumber + resolvedProfile`.

#### 4.2. Out-of-range initializer literals — ось литералов-кандидатов

`MAX+1`/`MIN−1` как **ошибка литерала** нельзя подменить выражением
`Number.MAX_USIZE + 1`: это уже другой semantic path. Для `usize/isize/number` текст
такого literal действительно зависит от target/defaultNumber.

Решение (ред. 3, аудит H11) — **ось литералов-кандидатов** в names вместо
correlated source variants: движок и `render` не меняются, классификацию делает
эталон.

1. Для каждого типа ось значений operand-matrix включает всех граничных
   **кандидатов**: валидные границы и соседние out-of-range литералы всех
   применимых профилей (для `usize`: `65535`, `65536`, `4294967295`,
   `4294967296`, …).
2. `render(n)` получает литерал как обычное имя оси — текст программы не зависит
   от target/defaultNumber; отдельная variant-механика не нужна.
3. Эталон классифицирует кандидата по `type + defaultNumber + resolvedProfile`:
   `65536` для `usize` — compile error на AVR (16-bit) и валидное значение на
   desktop/wasm32; вердикт входит в etalon, а не в генератор source.
4. `literalCandidateId` входит в case ID и manifest.
5. Эталон не выводит границы из текста литерала: границы он берёт из
   profile/spec model независимо. Это предотвращает одинаковую ошибку source и
   ожидания.
6. Дескрипторы значений явные (аудит H9, rename #321): `MIN` / `MIN_POSITIVE` /
   `MAX` / `MIN_BELOW` / `MAX_ABOVE` — единое семейство для всех типов; `MIN`
   у float = −`FLT_MAX` (Rust `f32::MIN`), положительный минимум — только
   `MIN_POSITIVE` (ловушки C `FLT_MIN` нет).

**TDD**

- Падающие tests: один и тот же кандидат-литерал `usize` даёт compile error на
  AVR-профиле и success на desktop-профиле (классифицирует эталон).
- Valid `Number.USIZE_MAX` даёт один source на всех targets.
- Кандидат без классификации в эталоне — ошибка self-test'а.
- `render` физически не получает settings object.
- Fixed-width types не порождают лишних кандидатов.
- Независимый эталон ловит намеренно неверную классификацию кандидата.

**Выход:** target-independent source + полный домен invalid literals без
ослабления L3, без передачи settings в `render` и без дополнительной
variant-механики в движке.

**Закрывает:** A10 и связанную с ним часть A09.

---

### Шаг 5 — Реализовать декларативный contract API и exports

**Действия**

1. Добавить typed `sets`, `settings`, `contract` (source-variant resolution не
   нужна — границы решает ось литералов-кандидатов, шаг 4.2).
2. Сохранить разделение зон на уровне типов:
   - names — авторские source values;
   - settings — только reserved execution keys;
   - contract — render/etalon.
3. Валидировать targets, strict rules и defaultNumber против compiler/shared
   dictionaries до регистрации.
4. Добавить `@tsclang/test-engine/matrix` export и канонические constants.
5. Не добавлять dictionary-producing functions; константы остаются видимыми массивами.
6. Сохранить существующие `run`, `compile`, `test`, `expect` совместимыми.

**Сначала падающие tests**

- canonical example из CONTRACT компилируется типово и регистрирует ожидаемые points;
- `render` не может получить settings;
- unknown target/rule/defaultNumber — ошибка;
- порядок регистрации не меняет IDs;
- `./matrix` import работает из потребителя пакета;
- литералы-кандидаты шага 4.2 доступны как данные оси.

**Проверки**

```bash
pnpm test:engine:lib
pnpm typecheck
```

**Выход:** работающий prerequisite API; ещё без языковой матрицы `add`.

**Закрывает:** API-часть A09 и механику A10.

---

### Шаг 6 — Ввести identity, дедуп и воспроизводимый manifest

**Действия**

1. `caseId` канонически кодирует все semantic axes, включая guard и все компоненты
   observation.
2. `executionKey` включает минимум:

```text
sourceHash, defaultNumber, canonicalStrictSet,
target, resolvedProfileHash, observation
```

3. Direct `fpu/bits/usize` overrides либо запрещены в `add` и вынесены в platform
   suite, либо автоматически отражаются в `resolvedProfileHash`. Предпочтительный
   вариант для пилота — запретить их здесь и оставить только resolved target profiles.
4. Cache key включает source и полную execution configuration; разные profiles не
   могут попасть в один artifact.
5. Manifest хранит:

```text
caseCount
executionCount
executionKey → { caseIds[], layers[], assertions[] }
```

6. Повтор sourceHash разрешён. Для одинакового hash сравнивается полный source.
7. JSONL канонически сортируется; summary содержит generator/version/hash и полные
   распределения по осям/слоям/tags.

**Сначала падающие tests**

- один source × два defaultNumber = два executions, не duplicate error;
- два logical cases × один execution = обе assertions сохранены;
- разные capability profiles не дедуплицируются;
- reversed strict-set ordering даёт один canonical ID;
- injected hash collision даёт ошибку;
- повторный dry-run побайтово воспроизводим.

**Выход:** identity/manifest layer без потери logical coverage.

**Закрывает:** A01, A11, A12.

---

### Шаг 7 — Построить независимый expected universe и completeness-checker

**Действия**

1. Создать отдельный `add.universe.ts`, который импортирует только canonical domain
   data, но не `Generate()`, не фильтры генератора и не etalon.
2. Построить expected semantic keys независимым порядком обхода и независимой
   реализацией Cartesian product.
3. Сравнить universe и manifest в обе стороны:
   - missing cases;
   - unexpected cases;
   - malformed IDs;
   - axis distribution mismatches;
   - missing assertions/layers/tags.
4. Отдельно сверить `caseCount`, `executionCount` и execution grouping.
5. Проверить, что union всех shards равен full universe, пересечения шардов либо
   отсутствуют, либо явно разрешены и не меняют итоговые assertions.

**Mutation tests, обязательные до зелёного dry-run**

- удалить одну точку;
- продублировать `caseId`;
- изменить binding/guard/observation в ID;
- потерять assertion при общем executionKey;
- удалить кандидата оси литералов;
- удалить/пересечь shard;
- подменить summary count.

Каждая мутация должна падать по названной причине.

**Выход:** completeness не является самосертификацией генератора.

**Закрывает:** A08 и независимо проверяет A01/A03–A06/A12.

---

### Шаг 8 — Реализовать groups/tags и structured snapshots

CLI-раннер уже существует и обязателен (#309 шаг 1: единственная дверь
`pnpm test:engine <путь> [-t имя]`, guard'ы пустых зелёных); этот шаг —
доменные groups/tags и structured snapshots поверх него.

**Действия**

1. В ядро engine добавить только универсальные groups/tags и summary «вне
   фильтра»; ядро не знает о доменных слоях и стадиях (их нет — CONTRACT §6.1).
2. Отбор подмножества для отладки — существующий `-t`-фильтр раннера по имени
   теста; стадийных селекторов (`--stage`/`--through`/`TSC_GROUPS`) в ядре нет
   и не появляется.
3. Добавить structured C-snapshot API поверх существующего `toMatchC`:
   - normalized declaration type;
   - operation/promotion form;
   - checked wrapper;
   - wrap casts;
   - full C только для предметных codegen cases.
4. Каждый aspect входит в observation ID и snapshot key. Отсутствующая запись под CI
   остаётся failure; обновление требует review diff.
5. Зафиксировать один финальный полный unfiltered прогон раннера.

**Сначала падающие tests**

- groups/tags попадают в summary и фильтруются `-t`;
- `-t` без совпадений — ошибка (guard пустых зелёных, уже в раннере);
- полный dry-run не меняется от `-t`-фильтра (manifest всегда полный);
- snapshots различают aspects при одинаковом имени теста;
- full-C snapshot не создаётся неявно для обычной матрицы.

**Выход:** все команды README реально поддерживаются и покрыты self-tests.

**Закрывает:** groups/snapshots-часть A09 и финальный прогон из A13.

---

### Шаг 9 — Сделать toolchain fallback детерминированным

**Действия**

1. Не регистрировать тесты условным `if (!toolchainReady)`.
2. Представить platform runtime case как один logical case с двумя результатами:
   - compile/fallback assertion;
   - runtime execution status.
3. Compile-fallback declaration присутствует в manifest всегда. При доступном
   toolchain используется уже выполненная compilation, без повторного лишнего запуска.
4. Локально отсутствующий toolchain:
   - compile assertion исполняется;
   - runtime явно `skip` с причиной;
   - весь case не засчитывается как runtime pass.
5. В обязательной CI-линейке отсутствие toolchain — infrastructure failure.
6. Dry-run manifest одинаков на машинах с разным установленным набором toolchain;
   различается только execution report.

**Сначала падающие tests с fake backends**

- available/unavailable backend дают одинаковый manifest;
- unavailable local backend не даёт silent pass;
- compile-fallback assertion сохраняется;
- unavailable required CI backend даёт infrastructure failure;
- repeated compilation не выполняется там, где engine может переиспользовать артефакт.

**Выход:** стабильный universe и честные environment-dependent statuses.

**Закрывает:** fallback-часть A13.

---

### Шаг 10 — Реализовать чистые generator, etalon и assertions `add`

**Действия**

1. `add.cases.ts` только декларирует случаи через contract API.
2. `add.etalon.ts` не импортирует compiler output, числовые результаты из source
   или expected universe. Он реализует правила языка независимо.
3. Integer — bigint, decimal — scaled bigint, f32 — Math.fround, f64 — только в
   пределах double semantics; 64-bit exact values не проходят через JS number.
4. Эталон возвращает discriminated union: success/value, TSC error/code+fragment,
   compile-only/structured snapshot expectation.
5. Guarded/unguarded safe-math, optional, string enum, NaN/Infinity/signed zero и
   target capabilities получают собственные unit vectors.
6. `add.test.ts` только maps case → engine execution → assertions. Дедуп execution не
   отбрасывает ни один assertion.
7. TS-арбитр остаётся отдельным self-test; он не вычисляет numeric etalon.

**Сначала падающие tests**

- известные ручные vectors, включая оба порядка string enum;
- integer/decimal/f32/f64 precision edges;
- MIN/MAX valid и out-of-range literal различаются;
- guarded success и overflow;
- direct/intermediate observations не теряются;
- NaN comparison/stdout следуют решению шага 2;
- ни один expected не создаётся из фактического compiler result.

**Проверки**

```bash
pnpm test:engine:lib
pnpm typecheck
```

Запускаются только self-tests, не языковая матрица.

**Выход:** полный генератор и независимый эталон, готовые к dry-run.

**Закрывает:** исполнительную часть A02–A08/A10.

---

### Шаг 11 — Выполнить полный dry-run и закрыть coverage gate

**Действия**

1. Построить полный JSONL (стадийных фильтров нет — прогон всегда полный).
2. Прогнать independent universe diff и все mutation tests.
3. Проверить воспроизводимость повторным dry-run.
4. Проверить shard union/intersection и canonical counters.
5. Внести в `add.plan.md` только фактические summary counts и generator/version/hash.
6. Провести review распределений: неожиданный ноль по оси/слою — blocker, даже если
   общий count выглядит правдоподобно.

**Gate: запрещено переходить к исполнению матрицы, если**

- есть missing/unexpected semantic keys;
- есть duplicate case IDs;
- потеряна assertion при дедупе;
- dry-run зависит от среды/toolchain;
- counts не воспроизводятся;
- любой ADD finding, определяющий ожидание, остаётся без арбитра.

**Выход:** точный, независимо проверенный объём матрицы; отозванные ручные оценки не
возвращаются ни в один документ.

**Закрывает:** DoD-часть A01/A03–A12/A16.

---

### Шаг 12 — Завершить #207: workers/shards и обязательные CI-линейки

**Действия**

1. Реализовать workers/shards поверх стабильного manifest, не поверх порядка случайной
   регистрации.
2. Проверить cancellation, timeout, retry policy и отсутствие смешивания cache profiles.
3. Сделать toolchain-линейки desktop/AVR/wasm/wasm32 обязательными для финального DoD.
4. Локальный прогон может иметь explicit skips; обязательный CI — нет.
5. Не использовать последовательный полный пилот как prerequisite к инфраструктуре.

**Тесты**

- Маленькие synthetic manifests и fake backends.
- Shard union сравнивается с universe.
- Failure одного worker не превращается в зелёный summary.
- Retry не дублирует logical assertions и не скрывает первичную ошибку.

**Выход:** инфраструктура готова к полному объёму без сокращения матрицы.

**Закрывает:** execution-часть A08/A11–A13.

---

### Шаг 13 — Исполнить полную матрицу с малыми finding-циклами

Единственная дверь запуска — раннер (CONTRACT §6.1):

```bash
pnpm test:engine packages/tests/test/cases-engine/02-syntax/arithmetic
```

Полный первый прогон выдаёт findings-бэклог целиком. Для каждого finding-цикла:

1. Зафиксировать factual diff против etalon.
2. Классифицировать F-A/F-B/F-C/infrastructure.
3. Для compiler bug — отдельный minimal TDD issue/commit.
4. Для спеки — решение и spec update в том же коммите.
5. Перепрогнать сьют после фикса; отладка отдельной точки — `-t`-фильтр раннера
   по подстроке имени (ID кодирует все оси), это не сокращает manifest.
6. Не двигаться дальше с незакрытым blocker и не помечать новый баг preemptive-xfail.

**Дополнительные проверки**

- После compiler changes — релевантные focused legacy/spec suites отдельными фазами.
- Не запускать полный legacy runner без аргументов.
- Счётчики executed/failed/skipped/infrastructure сверять с manifest.

**Выход:** полная матрица зелёная на обязательных CI-линейках, findings закрыты.

---

### Шаг 14 — Один финальный полный прогон и DoD

После закрытия findings:

```bash
pnpm test:engine packages/tests/test/cases-engine/02-syntax/arithmetic
```

Этот единственный unfiltered прогон исполняет полный manifest на одном
compiler build/commit. Отдельный «финал без snapshots» и последующий snapshot-only
финал не засчитываются как DoD. Точечный отладочный прогон `-t` допустим только
для расследования finding, не заменяет финальный прогон.

**Проверить**

- full manifest = dry-run = independent universe;
- case/execution/assertion counts совпадают;
- все tier-1 CI lines зелёные без required-toolchain skips;
- snapshots относятся к тому же commit;
- нет silent pass-through skips;
- все findings закрыты и spec синхронизирована;
- `CONTEXT.md` обновлён актуальной архитектурой и фактическими счётчиками.

**Выход:** пилот `add` технически готов; legacy L0 ещё не удалён.

---

### Шаг 15 — Отдельное решение о миграции L0

Только после отдельной санкции пользователя:

1. Ещё раз выполнить узкий legacy baseline:

```bash
pnpm tsx packages/tests/test/runner.ts 02-syntax/arithmetic/add
```

2. Убедиться, что L0 `console.log(3 + 4) → "7"` присутствует в новом сьюте.
3. Удалить старый case отдельным миграционным коммитом.
4. Обновить README checklist и фактические счётчики `CONTEXT.md`.
5. Закрыть соответствующую часть #207 после зелёного нового прогона.

**Выход:** миграция завершена без двойного владения кейсом.

## 5. Обязательные self-tests нового инфраструктурного слоя

До исполнения языковой матрицы должны существовать тесты следующих классов:

| Область | Минимальные негативные тесты |
|---|---|
| Contract API | Unknown setting, invalid value, settings leak in render, missing export |
| Variants | Missing, ambiguous, extra, intentionally wrong literal |
| Identity | Duplicate caseId, repeated valid sourceHash, injected hash collision |
| Execution grouping | Lost assertion, profile collision, non-canonical strict order |
| Universe | Missing case, unexpected case, bad axis distribution |
| Shards | Gap, overlap, dropped worker result |
| Фильтры | `-t` без совпадений — ошибка; отфильтрованный прогон не считается покрытием |
| Snapshots | Aspect collision, missing CI snapshot, accidental full-C snapshot |
| Toolchain | Environment-dependent manifest, silent local pass, CI missing toolchain |
| Etalon | Precision loss, NaN semantics, guarded overflow, string enum both orders |

Mutation tests должны доказывать, что проверки способны падать. Набор только
positive self-tests не закрывает A08.

## 6. Сквозной DoD рефакторинга

Рефакторинг считается завершённым только когда:

- [ ] Все A01–A16 имеют ссылку на закрывающий коммит и тест.
- [ ] A10 закрыт полностью: typed valid limits, documented inference и correlated
      out-of-range literals; никакая часть L3 не удалена.
- [ ] `render` не получает settings; configuration-dependent вердикты возможны
      только через явную reviewable ось литералов-кандидатов (шаг 4.2).
- [ ] Ни один expected не происходит из фактического compiler output.
- [ ] Полный продукт значений, guard contexts и structured observations виден в manifest.
- [ ] Optional `T | null` и `T?` присутствуют как отдельные syntax cases.
- [ ] NaN-противоречие спеки устранено.
- [ ] Independent universe и mutation tests зелёные.
- [ ] Manifest не зависит от установленных toolchains и порядка регистрации.
- [ ] Повтор sourceHash не считается ошибкой; duplicate caseId и потеря assertions — ошибки.
- [ ] Resolved profiles разделены в execution/cache identity.
- [ ] Все заявленные README API/CLI реально существуют и покрыты self-tests.
- [ ] Полная матрица исполнена; финал — один полный unfiltered прогон раннера.
- [ ] Обязательные tier-1 CI-линейки не содержат skips/infrastructure failures.
- [ ] Compiler/spec findings исправлены малыми TDD-коммитами, без обходов.
- [ ] `CONTEXT.md`, README, CONTRACT и `add.plan.md` отражают реализованное состояние.
- [ ] Legacy L0 удалён только после отдельной санкции пользователя.

## 7. Трассировка findings → шаги → доказательство

| Finding | Основные шаги | Обязательное доказательство закрытия |
|---|---|---|
| A01 | 1, 6, 7, 11 | Repeated source valid; duplicate caseId/collision tests; stable manifest |
| A02 | 1, 2, 10, 13 | TS 6.0.3 both-order probe + TSC expected tests/П3 decision |
| A03 | 3, 6, 7, 10 | Guard axis in IDs/counts/source; guarded success/overflow tests |
| A04 | 3, 7, 11 | Independent Cartesian product + mutation removal tests |
| A05 | 3, 6, 8, 10 | Finite domains; all observation components in IDs/snapshots |
| A06 | 2, 3, 7, 10 | Union/sugar/present/null/undefined positive+negative tests |
| A07 | 2, 10, 13 | Closed F-B, synchronized spec and NaN vectors |
| A08 | 7, 11, 12 | Two-way diff, mutation suite, shard union, worker failure tests |
| A09 | 4, 5, 8, 9 | Consumer import/type tests, real CLI/groups/snapshots/fallback |
| A10 | 2, 3, 4, 5, 10, 11 | Number.* valid limits + independent profile etalon + correlated invalid literals |
| A11 | 6, 12 | Profile collision and cache isolation tests |
| A12 | 1, 6, 7, 10 | executionKey grouping preserves every case/assertion; separate counters |
| A13 | 1, 8, 9, 12–14 | Environment-stable manifest + one final full unfiltered run |
| A14 | 1, 10 | Contract wording + no compiler-output import in etalon |
| A15 | 1, 8, 14 | README rules match actual stdout/structured/full snapshot behavior |
| A16 | 1, 11, 14 | No manual estimate; exact dry-run/final counters only |

## 8. Рекомендуемая последовательность коммитов

1. Docs alignment и регистрация audit findings.
2. Semantic arbitration: отдельные коммиты для независимых F-B/F-C решений.
3. Canonical domains + observations + guards + optional.
4. Number.* spec/inference fixes — отдельные TDD-коммиты.
5. Ось литералов-кандидатов + contract API + exports.
6. Identity/manifest/execution grouping.
7. Independent universe + mutation tests.
8. Groups/tags + structured snapshots (CLI-раннер — уже #309).
9. Deterministic toolchain fallback.
10. Add generator + independent etalon + self-tests.
11. Dry-run counts и coverage gate.
12. Workers/shards/CI.
13. Малые compiler/spec fixes по findings полного прогона.
14. Final full run + CONTEXT/README update.
15. Optional L0 removal после отдельной санкции.

Если шаг требует большого refactor раскрытия, он останавливается до зелёного
состояния, получает `investigation` issue и error test там, где иначе возможен тихий
баг. Матрица при этом не сокращается и не обходит сломанный путь.
