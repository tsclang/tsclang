# 04.7 — Инвентарь инвариантов владения (ownership invariants inventory)

> #429 stage A. Машиночитаемые оси: `packages/tests/test/matrices/ownership.ts`;
> карта покрытия: `packages/tests/test/matrices/coverage-map.ts`;
> аудит: `pnpm exec tsx packages/tests/test/matrix-audit.ts` — hard-fail гейт
> (stage C): и rot карты, и непокрытая клетка = exit 1; зеркало в engine-сьюте
> (`spec/04-ownership/ownership-matrices.test.ts`, «stage C gate»).

Назначение этого файла — не дублировать семантику разделов 04.1–04.6, а дать
**перекрёстный реестр**: каждый инвариант домена владения × его диагностика ×
покрывающая матрица × статус. Пустая ячейка или ячейка «—» = видимое
несоответствие: инвариант задокументирован, но не защищён. Правило сопровождения
(#429, процесс): **новая фича, добавляющая значение на ось (вид storage, вид
ресивера, вид выхода), обязана в том же коммите** добавить строку/клетку в
матрицу и кейс в карту покрытия — с stage C это не договорённость, а гейт:
непокрытая клетка роняет аудит и guard-сьют. Смена поведения домена = обновить
этот файл в том же коммите (спека над реализацией).

Правило честности карты (#431): маппинг клетки обязан опираться на прочитанный
код кейса (input.tsc), не на ярлык/комментарий. Аудит проверяет kind и
существование, но не семантику — семантическая ложь («кейс называется
catch-return, значит проверяет return e») вскрывается только человеком/чтением.
Красный кейс не вписывается в карту и не коммитится в корпус: его дом — баг-ишью
(шаг 1 TDD). Клетка при этом НЕ определяется в ownership.ts до фикса —
определённая клетка без кейса роняет гейт; клетка и кейс приходят вместе
коммитом фикса.

## Как читать таблицы

- **Диагностика** — E-номер (compile error) / panic (runtime abort) / «—» = нет громкой защиты, только тесты.
- **Матрица** — домен:клетка из `ownership.ts`; `нет` = инвариант ещё не оматричен.
- **Статус** — `покрыто` (клетки в карте) / `долг N` (клетки определены, кейсов нет) / `не матрицирован`.

## 1. Death — смерть владеющего значения (source × form)

Генеральный инвариант: деструктор — всегда; память — по стратегии источника;
после смерти auto-drop видит NULL/погашенный слот и ничего не делает (**ровно
один** free на каждое значение). Спека: 07-classes/07-classes-ownership.md.

| Инвариант | Диагностика | Матрица | Статус |
|---|---|---|---|
| Деструктор всегда, блок — по источнику (heap=free / pool=слот / arena=никогда per-block) | — | `death:*` | покрыто (18/18 форм, кроме ниже) |
| @pool: слот возвращается в пул при смерти; new после NULL-чека инициализирует слот заново | пул полон → throws-исключение (не panic) | `death:src=pool` | покрыто |
| @arena: bump-указатель НЕ откатывается смертью; освобождение только `Arena.reset()` оптом | panic E403 (перебор границы) | `death:src=arena` | покрыто |
| Порядок overwrite: pool — смерть старого ДО alloc нового; heap/arena — RHS-first | — | `death:form=reassign` | покрыто |
| Любое чтение после любой смерти (drop/move/null/overwrite; move-точки — assign/arg/return/**throw** #437) | E002 | `death:form=read-after` | покрыто |
| Незаконные формы drop (выражение, метод-форма, static-аллокатор, не-владелец) | E416 | `death:bad-form` | покрыто (все 4; non-owner — #430: стек-класс, тот же E416 на int/string/Arc) |
| Перенос арены: `let b = a` на @arena-объекте = перенос слота, старый гасится, блок остаётся в арене (strings=1: копия дала бы 2) | E002 (read-after) | `death:src=arena;form=move` | покрыто (#430) |
| Параметры-функции — не владельцы: reassign параметра не убивает старое | — | нет (осознанно: не-владелец вне death-домена) | — |

## 2. Array-store — хранилище массива × класс мутации

Генеральный инвариант (#386/#394): **`capacity > 0 ⇒ data в heap`** — free-макрос
освобождает `data` только при `capacity > 0`; рост делает realloc. Значит,
рост **запрещён** на любом ресивере, не владеющем своим storage. Спека:
08-collections/08-arrays-ownership.md.

| Инвариант | Диагностика | Матрица | Статус |
|---|---|---|---|
| Рост-мутаторы (push/unshift/splice+insert/resize/reallocate/идиома append) требуют owning-ресивер | E426 | `array-store:{static-bss,range-view,promise-all-slot}×growth` | покрыто 9/9 (10 [E]-кейсов: все три приёмника × push/append-идиома/unshift — D-3a #439) |
| Не-растущие операции (`a[i]=v` в пределах length, fill, sort, reverse, pop) легальны на не-владельцах — data-указатель не трогается | — | те же recv × `write-existing` | fixed-n — покрыто (D-3a #439); range-view — покрыто (#442: length-bounded checked-write, store → элемент source, прямая форма — compound literal); promise-all — покрыто (#441: `self->r`-квалификация записи в poll); static-bss — покрыто (#440: типизированная эмиссия `static Array_T`, checked-write fill-forward в пределах capacity) |
| `.slice()` — owned deep copy (malloc+memcpy, capacity=n): рост легален | — | `array-store:recv=slice-copy` | покрыто 4/4 (push #422, append/unshift/write #439 D-3) |
| Литерал владеющего массива всегда heap (staging-буфер → alloc+memcpy) | — | `array-store:recv=local;op=growth-push` | покрыто (#291) |
| Проверенная запись: ВСЕ записи во владеющие массивы — через `tsc_array_set_checked` (retain/не-retain RHS, release-old, регистрация cleanup) | panic E405 (OOB) | `array-store:recv={local,param,field,global};op=write-existing` | покрыто 4/4 (local #404, + param/field/global #439 D-3) |
| By-value параметр-массив = owned-локал callee: рост легален, ровно один free | E002 (read-after у caller) | `array-store:recv=param;op=growth-push` | покрыто 4/4 (push #394; append/unshift/write #439 D-3) |
| Рост и запись на `const`-массиве **легальны**: `const` фиксирует привязку (заголовок), не хранилище — interior mutability, П2-паритет (TS разрешает `const arr.push(...)`); запрещены лишь перепривязка и move из const (E003) | E003 (move/rebind) | `array-store:recv=const` (4 клетки) | покрыто (#430: push/append/unshift/write) |
| `T[N]` fixed: рост запрещён; литерал ровно N элементов | E426 (рост), E427 (header-методы), E428 (граница функции) | `array-store:recv=fixed-n` | покрыто 4/4 (write — D-3a #439; рост push/append-идиома/unshift — E426, фикс #438: локальные/глобальные/@static маршрутизируют через гейт не-владеющих данных). Остальная поверхность #443 закрыта диагностиками вместо invalid C: header-методы (`pop`/`fill`/`sort`/`reverse`/`slice`/`indexOf`/`join`) — E427; пересечение границы функции (`T[N]`-аргумент в `T[]`/`Ref`/`Mut`-параметр; параметр-`i32[3]` в функции/extension/closure/lambda) — E428. Per-method C-array реализации и widening в `Ref`/`Mut` — дизайн-фоллоуап |
| `Array.of/Object.keys/literals` в expression-позиции: тот же owning-контракт | — | `array-store:recv=fresh-result` | покрыто 3/3 (Object.keys push/append/unshift #439 D-3) |
| Spread-push = копия (источник жив), per-element ownership, тип элементов совпадает | E425 (mismatch) | `array-store:recv=local;op=growth-push` | покрыто (#415) |

## 3. Error-exit — владение payload на выходах (ctx × exit)

Генеральный инвариант (#350/#354/#355): пойманный payload **принадлежит ровно
одному** слоту на каждом пути; ранние выходы смывают live-слоты; владение уходит
наружу только с явным переносом (return e / throw e). Спека: 09-errors/09-cleanup.md,
10-async/10-async-ownership.md.

| Инвариант | Диагностика | Матрица | Статус |
|---|---|---|---|
| Result_free ровно один после цепочки catch; ранние выходы (break/continue/return) смывают live-слоты | — | `error-exit:ctx=sync` | покрыто 13/14; `return-error` — **красный: утечка value-плеча** (#432) |
| `return e` / `throw e` — единственная ссылка уходит вверх, free подавлен | — | `exit=return-error / rethrow-ident` | rethrow-ident sync+async покрыто; `return e` **красный в обоих ctx: value-плечо Result без владельца** (#432) |
| `throw a.err` / `throw box.data[0]` — retain-copy в temp, потом смыв, потом запись (#375) | — | `exit=rethrow-alias / rethrow-wrap` | rethrow-wrap sync+async покрыто; async rethrow-alias **красный: декларация arm-локала не эмитится** (#435) |
| `throw new E(...)` из arm: смыв слотов ДО материализации нового | — | `exit=throw-new` | покрыто (sync+async) |
| Async: bind-slot = последний throws-await трапа; arm-end free возобновляет поток | — | `ctx=async` | покрыто 8/14; долг 2 (finally-with-catch — **красный: hoisted-слот без release-on-overwrite** #433; value-slot-dropped — **красный: discard happy-value** #432) |
| finally без catch не глотает ошибку (#350) | E415 (в non-throws fn) | `exit=finally-no-catch` | покрыто (sync+async) |
| Union-catch: e = borrow, владение у Result | E415 (mismatch-формы) | `exit=union-catch` | sync покрыто; async **красный: bind-слот не объявлен в poll — invalid C** (#434) |
| Join обязан показать ошибку воркера; env освобождён на каждом маршруте; payload = MOVE из env | E415 (два маршрута) | `spawn-join:*` | покрыто 8/8 |
| Каскад владения в контейнерах (массив ошибок / поле-класс / capture) | — | `cascade:*` | покрыто 3/3 |
| AVR: без malloc/free на ошибке; ring-pool; release = no-op (осознанный трейд-офф) | — | `error-path:platform=avr-no-heap` | покрыто 1/1 |
| Бросок из любой позиции try-тела доезжает до ближайшего подходящего catch; payload в собственности ровно одного слота; live-слоты в точке броска смываются ровно один раз (#447 E1) | — | `throw-site:ctx={sync,async};site={top,nested-try,in-if,in-loop(sync)}` | покрыто 6/6 (nested-try sync+async приземлён #448: catchless внутренний try дивертит/репакает во внешний arm; throws-call в control flow try-тела — if/loop, braced/braceless, методы — дивертит в те же arms #450; красная поза вне продукта: async in-if/in-loop — **await в control flow try-региона отвергается громким E415 с slicing-текстом** #449, прямые throw работают) |

## 4. Move — перенос владения (source × position)

Генеральный инвариант (#447 E2): позиции потребления значения делятся на
**destructive-transfer** — assign (let-init) / arg / return / throw: источник обязан
умереть (zero-out слота или смерть фрейма), и на нём стоят все запреты — и на
**copy-store** — class-field store / array push: значение копируется с retain
(на перезаписи поля — release-old), источник остаётся владельцем, поэтому
store-позиции легальны из любого читаемого источника. Спека: 04-ownership.md,
07-classes/07-classes-ownership.md, 08-collections/08-arrays-ownership.md.

Ось `field` требует уточнения владельца: `field` = чтение `o.f`, где у `o`
есть zero-out-слот (let-локал или глобаль); `field-param` = владелец —
`this`/value-параметр (слота нет). Поле const-владельца относится к оси
`const`. Спека: 07-classes-ownership.md §let/arg/return.

Позиция `throw` (#437): владение покидает фрейм через error-выход, поэтому
деструктивность гарантируется самим выходом — как `return`, в отличие от
assign/arg. Local/param — move (чтение после `throw x` → E002 во всех формах:
propagation, divert #436, async); const — легальный move-out (фрейм умирает,
никакого E003 — асимметрия та же, что у return); `Ref<T>` — E415 (не
Error-класс, честный отказ); field/field-param/elem — borrow retain-copy
(#375/#436): владелец сохраняет payload читаемым, throw-сайт для них —
borrow-exit, не transfer. Спека: 09-errors/09-errors.md (sync divert #436,
async throw).

| Инвариант | Диагностика | Матрица | Статус |
|---|---|---|---|
| let-локал и by-value параметр (callee-owned локал) переносятся во все 6 позиций: transfer (assign/arg/return/throw) — zero-out/смерть фрейма/error-выход, store — retain-copy | — | `move:src={local,param}` | покрыто 12/12 |
| const-источник: transfer-позиции запрещены — let-init/arg/push → E003 (strict-режим: W008 + zero-out); `return`/`throw` и class-field store **легальны** — фрейм умирает вместе с биндингом / копия с retain | E003 (W008 strict) | `move:src=const` | покрыто 6/6; асимметрия return-vs-остальное закреплена кейсом `move-const-return` — investigation **#454** (задокументировать как легальное, Rust-паритет: move из non-mut биндинга легален) |
| `Ref<T>` — не владелец: assign → E004, arg (в owned-параметр) → E016, throw → E415 (не Error-класс); escape-позиции return/field/elem → E016 (#451: раньше молча эмитился invalid C — pointer as value; Mut/Arc-источники — тот же контракт `_checkBorrowIntoOwnedSlot`, указательные слоты хэндл легально хранят) | E004 / E016 / E415 | `move:src=ref` | покрыто 6/6 (#451: return/field/elem приземлены error-кейсами) |
| Поле с zero-out-владельцем (let/глобаль): let-init легален (string-поле — retain-copy, array-поле — перенос хэндла + memset zero-out); arg/return → E007 при любом владельце поля; throw легален — retain-copy, владелец сохраняет payload (#437) | E007 | `move:src=field` | покрыто 6/6 |
| Поле `this`/param-владельца (без zero-out-слота): let-init/arg/return → E007; throw и elem-push легальны — retain-копия, владелец не теряет значение | E007 | `move:src=field-param` | покрыто 5/5 живых; class-field store — **красный: паразитный E003 на звуковой retain-копии** (та же поза с let/const-владельцем зелёная) — **#453** |
| Элемент массива (`a[i]`): transfer-позиции (assign/arg/return) → E009 (массив остаётся владельцем); store-позиции легальны — class-field store и **плоский** push дают retain-copy; throw — retain-copy (#437), массив сохраняет элемент | E009 | `move:src=elem` | покрыто 6/6; вложенный `T[][]` push — **красный: неопределённый хелпер `tsc_array_push_Array_Inner` (invalid C) + push-форма обходит E009-гейт** — **#452** |
| Store массива-поля целиком (`o.arr = src`) двигает хэндл массива — это домен array-store, не move; источник всё равно проходит E003/E009-гейт | E003/E009 | `array-store:recv=field;op=write-existing` | покрыто (домен 2) |
| strict-релаксация move из const (W008 + zero-out вместо E003) | W008 | нет (осознанно: режимная ветка, не отдельная клетка; пиннинг — кейсы `warn-move-const-*`) | покрыто кейсами |

## 5. Borrow — совместимость caller/callee (source × param) + примитивы

Генеральный инвариант (#447 E3a): вид параметра на вызове полностью определяет
семантику сайта вызова. Владелец (let/const) кормит свой вид и нижестоящие
(downgrade неявный); заём пере-заимствуется только «в сторону» — Ref→Ref,
Mut→Ref/Mut, Arc→Ref/Arc. Спека: 04-ownership/04-borrow.md (матрица
совместимости 5×4; E128).

| Инвариант | Диагностика | Матрица | Статус |
|---|---|---|---|
| let-владелец передаётся в Ref/Mut/owned-параметры без ограничений | — | `borrow-arg:src=let` | покрыто 3/3 живых; let→Arc — **красный: молча эмитится invalid C (значение в pointer-параметр)** — **#455** |
| const-владелец: Ref-параметр легален; Mut → E013; owned → E003 | E013 / E003 | `borrow-arg:src=const` | покрыто 3/3 живых; const→Arc — та же эмиссия invalid C — **#455** |
| `Ref<T>`: re-borrow как Ref легален; Mut → E015; owned → E016; Arc → E015 | E015 / E016 | `borrow-arg:src=ref` | покрыто 4/4 |
| `Mut<T>`: downgrade до Ref и re-borrow как Mut легальны; owned → E016; Arc → E015 | E015 / E016 | `borrow-arg:src=mut` | покрыто 4/4 |
| `Arc<T>`: downgrade до Ref и re-share как Arc легальны; Mut → E015; owned → E016 | E015 / E016 | `borrow-arg:src=arc` | покрыто 4/4 |
| Ref/Mut standalone-примитива отклоняются во всех трёх позициях (param/local/capture); deny-set шире E106 — boolean/char/d32; заём внутри complex-типов (слот массива, поле класса) остаётся легальным — вне этого домена | E128 | `borrow-prim:pos={param,local,capture};kind={ref,mut}` | покрыто 6/6 (+ дубль-кейсы boolean/char/d32 на тех же клетках) |

## 6. Borrow — трекинг заёмщиков (local × return × quarantine × await)

Генеральный инвариант (#447 E3b): unique-Mut трекинг локальных источников,
побег заёма из фрейма, карантин источника при живом borrow-return и запрет
заёма через suspend-точку. Спека: 04-ownership/04-borrow.md (правила 1–4,
Conservative Union).

| Инвариант | Диагностика | Матрица | Статус |
|---|---|---|---|
| Mut-биндинг: let-владелец — ок; const → E013; при живом Ref → E014; при живом Mut → E012 (правила 1–3 checker'а) | E012/E013/E014 | `borrow-local:kind=mut;from={let,const,ref-active,mut-active}` | покрыто 4/4 (+ дубль-позы var-биндинг / mutate-аргумент / read-then-mutate на тех же клетках) |
| Ref-биндинг: let, const и живой Ref — ок (immutability ≠ exclusivity: запрет — только Mut); const не может лишить права читать | — | `borrow-local:kind=ref;from={let,const,ref-active}` | покрыто 3/3 |
| Ref при живом Mut: правило 2 проверяется в оба порядка (Mut-при-Ref и Ref-при-Mut — E014); Mut-биндинг умирает со скоупом, источник снова даёт Ref (#456) | E014 | `borrow-local:kind=ref;from=mut-active` | покрыто 1/1 (+ пин scope-release ref-after-dead-mut на клетке ref\|let) |
| Заём поля const-владельца запрещён в обоих видах: владелец не может выдать interior mutability, которой у него нет | E018 | `borrow-local:kind={ref,mut};from=field-const` | покрыто 2/2 |
| Заём покидает фрейм только из параметра (caller-owned переживает смерть фрейма); локал и элемент массива — висячие (правило 2) | — | `borrow-return:ret={ref,mut};src={param,local,index}` | покрыто 6/6 (param — ok, local/index — отказ; E-кейсы pinnят отказ) |
| Ref-return карантинит только мутацию источника: чтение и read-only-члены (`arr.length`) легальны; действия — через сам результат или после освобождения скоупа заимствования (Conservative Union) | E010 | `borrow-quarantine:ret=ref;act={read,write,method,via-result,scope-release}` | покрыто 5/5 |
| Mut-return — тотальный карантин источника: чтение/запись/метод запрещены, пока жив результат; легальны via-result и после scope-release | E011 | `borrow-quarantine:ret=mut;act={read,write,method,via-result,scope-release}` | покрыто 5/5 |
| Заём не переживает await (правило 4): прямой биндинг и capture в замыкании — оба E019; owned-значения через await проходят (вне домена) | E019 | `borrow-await:kind={ref,mut};form={direct,closure}` | покрыто 4/4 |
| @static let: множественный Mut разрешён (глобальный слот, алиасинга нет по построению) | — | нет (осознанно: побег из unique-Mut по построению @static; пиннинг — кейс `static-multi-mut`) | покрыто кейсом |

## 7. Arc/Weak — слоты ARC и слабые ссылки (assign × field × death × weak-flow × reject × escape)

Генеральный инвариант (#447 E4): семантика присваивания в Arc-слот по виду
RHS (fresh / retain / transfer / borrow), lifecycle Arc-полей и смерть
слотов, Weak-поток и запреты wrapper'ов. Спека: 04-ownership/04-arc-weak.md.

| Инвариант | Диагностика | Матрица | Статус |
|---|---|---|---|
| Инициализация слота по RHS: `new` — свежий блок refcount=1; handle — retain-copy; call — transfer (уже refcount=1); clone — свежая deep-копия; `o.f` — borrow (без retain и без slot-cleanup: владелец остаётся единственным владельцем) | — | `arc-assign:rhs={new-arc,handle,call,clone,field-read};form=init` | покрыто 5/5 |
| Reassign: drop-old release displaced-ссылки + правило RHS (retain/transfer/borrow) + ресинк slot-cleanup под новое состояние владения | — | `arc-assign:rhs=*;form=reassign` | покрыто 5/5 (+ пин-кейс ownership-walk: primary → share → primary → borrow) — #457 |
| Arc-поле: store из `new T(...)` — alloc + ctor на блоке; nullable-поле стартует с null и принимает тот же store; смерть владельца релизит ссылку поля (каскад X_free) | — | `arc-field:act={store-new,store-null,owner-death}` | покрыто 3/3 |
| Смерть слота: owned-primary платит X_free + release; empty-класс — голый release (wrapper не эмитится); string-поле умирает каскадом с блоком; retain-копия — только свой release | — | `arc-death:slot={owned-primary,owned-empty,owned-string-cascade,retain-copy}` | покрыто 4/4 |
| Weak: копия без retain; deref только через upgrade; upgrade = null-check + refcount>0 с narrowing к живому Arc; последовательные upgrade'ы оба валидны; смерть владельца релизит его Weak-слот (weakcount падает) | E022 | `weak-flow:act={create,upgrade-live,upgrade-dead,upgrade-cond,upgrade-double,owner-death,deref-err}` | покрыто 7/7 (+ дубль-позы free / after-drop / scope-exit на клетке upgrade-dead) |
| Запреты wrapper'ов: `Arc<@heap T>` / `Weak<@pool T>` — указательная форма уже есть; примитивы; `Shared<T>` — не тип; Arc-хэндл в owned(move)-параметр; печать композита без печатной формы (Map/DU/…); ARC без heap-аллокатора | E106 / E121 / E016 / E416 / E301 | `arc-reject:what={heap-class,pool-weak,primitive,unknown-type,move-method,print,alloc-none}` | покрыто 7/7; печать `Arc<T>` на класс с полями больше не запрет — разворачивается в поля, `null` для нулевого хэндла (#335, кейс `arc/print-arc`) |
| Побег из фрейма: Arc-return retain'ит источник (остаётся доступным), Weak-return — копия; карантин источника нет — в отличие от borrow-return (E010/E011 не возникает: refcount держит значение живым) | — | `arc-escape:ret={arc,weak}` | покрыто 2/2 |

## 8. Clone — deep copy (form × payload × escape × gate)

Генеральный инвариант (#447 E5): два синтаксиса — одна семантика deep copy;
категории полей/элементов выводимого `X_clone`; clone как обход E007/E009;
гейт `implements Clone` на всех входах. Спека: 04-ownership/04-clone.md.

| Инвариант | Диагностика | Матрица | Статус |
|---|---|---|---|
| Два входа — одна семантика: `.clone()` и `structuredClone()` дают независимую deep-копию; value-цель — новый X; @heap и Arc — свежий блок (tsc_malloc / tsc_arc_alloc, заголовок сброшен) | — | `clone-form:target={value,heap,arc};entry={method,fn}` | покрыто 6/6 |
| Категории payload: примитивы — по значению; string-поле — retain; вложенный value-класс — Y_clone-рекурсия (гейт вирален); shape — сырая C-копия; сам string — tsc_string_clone; массивы — поэлементно (slice для примитивов/строк, X_clone для классов, свежая аллокация на @heap-указатель); @heap nullable-цепь — malloc+clone на звено; Arc-payload реклонирует owned-поля (Arc/Weak-поля — шарденные указатели by design); рукописный `clone()` выигрывает у выводимого | — | `clone-payload:what={trivial,string-field,nested-value,shape,string-type,array-prim,array-string,array-class,array-heap,heap-nullable,arc-nested,arc-array,manual}` | покрыто 13/13 |
| clone() заимствует источник — легальный обход E007/E009: копия из поля в let-слот, в аргумент, return из поля и return из элемента массива; источник жив после | — | `clone-escape:via={field-let,field-arg,field-array-return,elem-return}` | покрыто 4/4 |
| Гейт `implements Clone` (или рукописный `clone()`): отказ на всех целях и входах — метод, structuredClone, элементы массива | E025 | `clone-gate:target={value,heap,arc,array};entry={method,fn}` | покрыто 8/8 |

## 9. Документированные инварианты вне матриц (stage E — триаж)

Перечислены компактно; у каждого уже есть спека и диагностика, но нет
машиночитаемой матрицы. Появление повторяющихся багов в теме = сигнал
вывести её осями. Полная семантика — в разделах ниже по ссылкам.

- **Borrow (Ref/Mut)**: aliasing XOR mutability; скоуп-лайфтаймы; правила
  1–5 (глобал, return-локал, Conservative Union, через await, замыкания-ARC).
  Оматричены: caller/callee + E128 — `borrow-arg`/`borrow-prim` (E3a,
  раздел 5); Mut-tracking, borrow-return, Conservative Union quarantine,
  borrow через await — `borrow-local`/`borrow-return`/`borrow-quarantine`/
  `borrow-await` (E3b, раздел 6). Замыкания-ARC (правило 5) — не оматричены.
  Спека: 04-borrow.md.
- **Arc/Weak**: retain/release на присваивании; primary-slot death convention
  (#394); Weak как единственный break циклов; E106. Спека: 04-arc-weak.md.
  Оматричены: assign × form, field-lifecycle, slot-death, weak-flow, reject,
  escape — `arc-assign`/`arc-field`/`arc-death`/`weak-flow`/`arc-reject`/
  `arc-escape` (E4, раздел 7).
- **Clone**: гейт `implements Clone` (E025), виральность, @heap-указательная
  форма, Arc deep clone. Спека: 04-clone.md. Оматричены: form × entry,
  payload-категории, E007/E009-обход, гейт × входы — `clone-form`/
  `clone-payload`/`clone-escape`/`clone-gate` (E5, раздел 8).
- **Error-contract (E415-семейство)**: throws-покрытие, exact-name, union-порядок,
  Result-as-value. Спека: 09-errors.md. Частично внутри `error-exit`; отдельной матрицы нет.

## Диагностики домена (сводка)

E002 (use-after-death) · E003 (move из const) · E004 (move из Ref) · E006 (moved field) ·
E007/E009 (move из field/element) · E010/E011 (Ref-/Mut-return карантин источника) ·
E012/E013/E014 (double-Mut / Mut из const / Mut при живом Ref) ·
E015 (несовместимый borrow-вид) · E016 (move-метод на borrow) · E018 (заём поля const-владельца) ·
E019 (borrow через await) · E020 (capture без Ref/Mut) · E021 (spawn-мутация глобала) ·
E022 (deref Weak без upgrade) · E025 (no Clone gate) · E106 (Arc/Weak на heap/pool/примитиве) ·
E121 (unknown Shared) · E128 (Ref/Mut на примитиве) · E129 (value cycle) ·
panic E403 (arena bump) · panic E405 (array OOB) · E301 (ARC без heap-аллокатора) ·
E415 (error-contract) · E416 (drop-формы) ·
E418 (spawn env non-const capture) · E422/E423 (nullable field / static indirection) ·
E425 (spread type mismatch) · E426 (growth на не-владельце) · W008/W014/W017.
