# CONTEXT.md — TSClang Internal Knowledge Base

> **Purpose:** Self-contained knowledge dump for AI sessions. Read this FIRST. Last updated: 2026-12-18.

---

## 1. TL;DR

**TSClang** = TypeScript-like language (`.tsc`) compiled to C. Stack: Node.js ESM.
- **Monorepo (pnpm workspaces):** `@tsclang/ast` (pure AST/token/symbol types) · `@tsclang/compiler` (core library: lexer→parser→codegen→C + runtime + profiles) · `@tsclang/cli` (binary: dispatcher + commands + LSP) · `@tsclang/pm` (package manager domain: lock/manifest/registry/semver; npm-семантика install/remove, mock-реестр) · `@tsclang/tests` / `@tsclang/test-engine` · `@tsclang/spec`
- **Compiler:** `packages/compiler/src/compiler/` (lexer → parser → codegen → C). Public API barrel: `packages/compiler/src/index.ts`. `strict: true`, ZERO @ts-nocheck.
- **Runtime:** `packages/compiler/src/runtime/runtime.h` (single-header C library)
- **CLI:** `packages/cli/src/index.ts` (диспетчер) → `packages/cli/src/cli/commands/*.ts`
- **Tests:** 3055 case corpus (3055 green + 8 env-skips, чистовый прогон волны 2027-01-02) + spec-suites + engine self-tests (см. §8)
- **Targets:** desktop, Android, iOS, AVR, NES, Genesis, Spectrum, DOS, PS2, WASM
- **CI (монорепо):** `.github/workflows/ci.yml` — матрица ubuntu/windows/macos (build+typecheck+корпус по фазам), джоба `macos-ios` (Xcode CLT + libuv-бандл из platform-ios в `TSC_LIBUV` + corpus run-ios/build-ios/run-ios-async, #287), `.github/workflows/android-nightly.yml` (эмулятор aosp-atd API 34 x86_64, run-тир android + libuv-бандл для async-кейса; #283+#287)
- **Next goal:** Self-hosting (#47–#50)

---

## 2. Compiler Pipeline

```
input.tsc → lexer.ts → parser.ts → semantics.ts → [optimizer.ts] → codegen.ts → runtime.h → output.c
```

**Entry points:** `codegen()` in `codegen.ts:26`, `compileTsc()` in `compile.ts` (recursive imports).

**Semantic pass (#208, `semantics.ts`):** runs in `compileTsc()` after parsing, **before codegen and before the artifact cache**. Two namespaces: type space (file-level set, hoisted, position-insensitive) + value space (scope chain, TDZ positional check, `var` hoists to function scope, nested-fn deferred execution bypasses TDZ). Codes: E121 unknown type, E122 undeclared ident (incl. TDZ), E123 duplicate decl (overload sets + interface/class merging legal, first binding wins), E124 literal/annotation mismatch (kind mismatch only; fractional value → E100, int range → E101, char string length → E102 stay in codegen; target `number` IS checked — it is not in PRIMITIVE_MAP, explicit branch, `let x: number = true` → E124). Allowlists: `BUILTIN_TYPE_NAMES` / `BUILTIN_VALUE_NAMES` (wrapper ctors, numeric namespaces `i32.parse`, utility types). Max 10 errors. Throws standard error bag (`isTscErrorBag`). `strict: ['safe-math']` pre-declares `MathError` type. `checkSemantics()` возвращает `TscError[]` warnings (API с #294; W013 удалён в #295 — сейчас warnings почти всегда пусты, механизм остался для будущих диагностикум) — см. §16; `compile.ts` мерджит их с codegen-warnings в оба пути возврата.

**Pre-scan:** Populates `this.classes`, `this.interfaces`, function signatures before body codegen.

**Generics:** Monomorphization in `generics.ts`. Each instantiation generates separate C code.

**Module bundling:** `compileTsc()` recursively compiles imports. Module prefix mangles all C symbols.

---

## 3. Codegen Architecture

**Context class** (~1710 lines). **Fully typed** (Phase 2.3+2.4): 185 typed properties (100 constructor + 85 dynamic), no `[key: string]: any`, zero `any` annotations in entire compiler. All codegen logic is **free functions** (`emitFoo(ctx, ...)` ) — mixin objects, `Object.assign`, declaration merging, `fn.bind(ctx)` all eliminated. Extracted state: `ScopeManager`, `BorrowTracker`, `OutputBuffer`.

**Module map (free functions, not mixins):** `top-level/` (7), `stmt/` (5), `expr/` (5), `calls/` (9), `types/` (4), `misc/` (5), `async/` (6), `stdlib-registry.ts`, `resolve.ts`, `infer.ts`.

**Common patterns:** `_ensureXxx()` (lazy typedefs), `exprToC(ctx, node)` (expr→C), `define()`/`lookup()` (scope), `hoistClosure()` (lambda lifting).

**Phase 2.4 COMPLETE (all steps):** `resolve.ts` + `infer.ts` converted from last 2 mixin objects to free functions. `TypeChecker` class deleted (was only a `fn.bind(ctx)` binder). Zero mixin objects remain. Phase A/B split (type declarations before functions). Explicit monomorphization pre-pass (`generics.ts`). `CodeGenThis` alias removed. ~232 delegating methods on Context retained as **dependency inversion layer** (breaks ESM circular imports between 10+ subsystems — not dead code). Pure pre-pass architecture rejected: type tables mutate during codegen, memoization unsafe (#153 analysis).

---

## 4. Type System → C Mapping

See `spec/03-types/` for full details. Key mappings:

| TSC | C | Notes |
|-----|---|-------|
| `i32` | `int32_t` | AVR `int`=16bit! |
| `f64` | `double` | `defaultNumber` on desktop |
| `d32` | `d32_t` (= `int32_t`) | Decimal fixed-point, scale=10000, 4 dp |
| `string` | `String` (struct) | ARC, NOT `char*` |
| `T[]` | `Array_T` | heap, growable |
| `T \| null` | `opt_T` | `{ bool has_value; T value; }` |
| `Ref<T>` | `const T*` | immutable borrow |
| `Arc<T>` | `T*` + refcount | desktop only |

**Critical:** `boolean`/`string` (TSC) vs `bool`/`String` (C). Reserved prefixes: `ref_`, `mut_`, `arc_`, `opt_`, `Array_`, `Result_`.

---

## 5. Ownership Model

| Operation | Primitive | String | Class/Array |
|-----------|-----------|--------|-------------|
| `let b = a` | copy | retain | **move** + zero-out |
| `foo(a)` (T param) | copy | borrow | **move** + callee releases param |
| `foo(a)` (Ref param) | copy | borrow | borrow |
| `return a` | copy | retain | move |

**Borrow checker:** Aliasing XOR mutability. `Ref<T>` multiple OK, `Mut<T>` exclusive. Use-after-move = E002.

**Move из поля объекта (#355 п.9):** `let b = o.inner` (owned-поле) — move + `memset(&o.inner, 0, sizeof(Inner));` после копии; const-объект → E003 (strict: W008 + затирание), `Ref<T>`-параметр → E004; повторное чтение поля → E006. Затирание только для C-затираемых деклараций — helper `_moveZeroableC` в vardecl.ts: классы/структуры и `Array_` затираемы, tuples/скалярные алиасы держат C-`const` → E003 даже в strict. GOTCHA: два Ident-пути vardecl — ранний спец-обработчик (~1455) эмитит Ident/ArrayLiteral-RHS, поздний общий (~1842) — Member; правки zeroing для Ident только в раннем.

**Поле/элемент в move-позиции = E007/E009 (#384):** сырая поверхностная копия `o.inner`/`arr[0]` в позициях (а) аргумент by-value owned-параметра, (б) return-значение, (в) let-init из владельца без zero-out-слота (`this`, value-параметр) — раньше молча компилировалась в преждевременный+двойной release. Перехватчик — `ctx._checkMoveOutOfOwner(node)` (codegen.ts, рядом с `_checkFieldMoved`): Member-цепочка до корня-Ident (`this`.ctype = имя класса, isPointer — ОТДЕЛЬНЫЙ флаг, суффикса `*` нет), геттер/метод в цепочке = свежее значение (не ошибка), pointer-поле (`X *` nullable/@heap) = заимствование, финальный тип — ошибка только если `_userClass && _classFreeFn` (класс без ресурсов, напр. `Pair{a:i32;b:i32}`, тривиально копируем — геттер `return this.pair` легален; регресс new-class-chain). Index-ветка — расширенный E009 (элемент-класс с `_free`; let-позиция E009 строже — все непримитивы). Хуки: (а) ТРИ места диспетчеризации — `_moveMarkOwnedArgs` (методы+closure, method-dispatch.ts ~993) И инлайн-цикл прямого вызова (call-dispatch.ts ~572, GOTCHA: прямой вызов НЕ идёт через `_moveMarkOwnedArgs`); (б) control-flow.ts Return после E017-проверок, skip isRef/isMut-return; (в) vardecl.ts Member-ветка после E003/E004. Обходы: `Ref<T>`-параметр (`look_ref_Inner(&self.inner)`), копия конструктором, `.clone()` (A2). Массив-поля `o.arrField` и элементы-массивы `arr2[0]: Array<Y>`: let/return-позиции закрыты A3 (§45 — те же E007/E009, move+memset у let-владельца), arg-позиция легальна (callee не free-ит параметры-массивы — single free).

**Класс-элементы массивов (#355 п.10):** `arr[i] = it` (замена существующего, i < length) — retain-copy контракт зеркально field-assign #354: `{ X _tsc_tmp = it; retain-поля; X_free(&arr.data[i]); arr.data[i] = _tsc_tmp; }` — ветка в assign.ts стоит ПОСЛЕ append-идиомы `a[a.length]=v` (та растит length push-макросом, регистрирует cleanup, сбрасывает arraySize — перехват ломает чтения: compile-time OOB-fold `a[0]` превращается в checked-get, cleanup теряется; регресс mx-container-array-of-errors). `arr.push(it)` класс-элемента — move: E002-пометка + затирание `it = (X){0};` через `_postStmtCleanups` (method-dispatch push), const → E003 / strict W008 (как call-args). GOTCHA: append-идиома и push расходятся семантически (retain-copy vs move) — осознанно, задокументировано. `Array<@heap-класс>` → E416 (helper `_rejectHeapClassArrayElem` в types/helpers.ts, вызовы в new-expr + ArrayLit): элемент резолвится в `X *`, ident-раундтрип `X__` теряет указательность → невалидный C; фича = issue #361; дыра интерима: `let a: X[] = []` + push не детектится.

**Массив-поля — инвариант heap-or-zeroed (#386):** payload поля `o.arr: Inner[]` всегда heap-аллокация или нули — литералы/`new T[n]` в поле heapify-ятся на всех путях инициализации (defaults, ctor-тело, присваивание), присваивание `o.arr = …` освобождает старый payload ДО записи (перехватчик `_tryArrayFieldAssign`, misc/array-field-assign.ts). `X_free` каскадит `tsc_array_free_<T>(&self->f)` без условий (макрос null-safe; DU — per-tag `arrayByTag`). `let b = o.arr` — move + memset + cleanup получателя (утечка A3 снята). `o.arr.push(x)` — elemType из `inferType(ресивера)`, НЕ дефолтный i32. Подробности — §46.

**Move-параметры классов (#355 follow-up):** value-класс-параметр функции (`function take(it: Item)`) — owned-локальный callee: `X_free(&p)` теми же маршрутами, что и локали (конец скоупа / returns / goto-cleanup; подавление при `return p;` через `_suppressCleanupFor` — отдача владения наружу; раньше callee НЕ освобождал параметр вообще = утечка heap-payload). Механика: параметры живут вне блоков → буфер `ctx._pendingParamCleanups: string[] | null` наполняется в emitFuncBody (define-цикл; критерий `ctx.classes.get(ct)?._userClass` + `_ensureClassFree`), visitBlock съедает его сразу после push фрейма тела, регистрации через `_registerCleanup` сохраняют goto-маршрутизацию; буфер fn-scoped — вложенные блоки видят null. Флаг `_userClass` в ClassMeta ставится ТОЛЬКО в class.ts `_classEntry` (top-level `class`/`struct`): синтетические shape (`_anon_*` deferredAnon, Pick/Omit/Partial, inferObjLitType) НЕ освобождаются — алиасят заимствованные поля (double-release) и не имеют typedef в C. Call-site затирание источника move-аргумента (call-dispatch.ts): критерий расширен с `let` на `_isFnParam` (ctx.define помечает; переадресация `pass(a)→take(a)` — иначе cleanup источника + release callee = double free) и `const && strict && _moveZeroableC` (W008 предупреждал, теперь честно затирает C-слот). GOTCHA: `_ensureClassFree → _getStringFields → resolveType` впервые резолвит синтетические field typeAnn — deferredAnon (vardecl.ts) обязан ставить `_internal: true`, иначе E106 «"String" is not a valid TSC type» (противообразец generics.ts:124; match/tuple/call-dispatch хранят `ctype` без typeAnn — безопасны). GOTCHA: `_ensureClassFree` в emitFuncBody поднимает `X_free` выше user-функций — порядок expected.c меняется ДАЖЕ когда free-вызов подавлен `return p;` (реген mx-sync-rethrow-wrap-call — дифф только перестановка). Ограничения #355 сняты #366/#367: (1) лямбды/замыкания — value-класс-параметр теперь owned-локаль callee в ОБОИХ hoist-путях (`_hoistArrowImpl` new-expr.ts / `_hoistClosureImpl` closures.ts): те же `_paramCleanups` → `_pendingParamCleanups` → visitBlock; expr-тело — temp `_lam_ret_N`/`_clo_ret_N` + free + return (кроме `return p;` — suppress). GOTCHA: hoisted-лямбды эмитятся в секции lambdas ВЫШЕ topLevel, где живут companion-определения `X_free` → обязательна forward-декларация `ctx.addFwd('static void X_free(X *self);')` (fwdDecls-секция идёт до lambdas; без неё implicit-declaration). (2) методы — call-site move-маркировка через общий helper `_moveMarkOwnedArgs` (method-dispatch.ts; применяется в static/iface/heap/opt_ref/value ветках + обеих closure-ветках call-dispatch.ts), питается `_resolveMarkableParams` от AST-params callee (`MethodInfo.params` — собирается в decorators.ts `_methodNames.set`; для iface — MethodSig из `ctx.interfaces`). Маркировка идентична функциям: E002 повторное чтение, E003 const (strict: W008 + zeroing), E016 Ref/Mut/Arc, затирание `a = (X){0};` через `_postStmtCleanups`; критерий owned — resolved C-тип параметра value-`_userClass` (не `X *`, не shape). Осталось осознанным ограничением: shape-классы не освобождаются/не маркируются; self move-методов (`X_m(*a,…)`) не маркируется (возможный follow-up).

**Death points heap/pool/arena owner-локалей (#399 s2–s3, механика в §58, арена — §59):** `drop(x)` — универсальный ownership-стейтмент (consume: `_moved` → E002 после); каждое переприсваивание owner-локали (`h = new X()`, `h = null`, `b = a` move) — смерть старого значения: pool освобождает старый слот ДО RHS (конечный ресурс), heap — RHS-first, arena — `X_free` без освобождения блока; fn-параметры НЕ владельцы (`_isFnParam`). `@alloc(strategy: …)` десахарится в `@heap`/`@pool(N)`/`@arena(name)` до всех проверок.

**Cleanup:** `_blockCleanupStack`, `_heapVarStack`. Throws functions use `_cleanup:` label. Auto-destructors for classes with string fields.

**Arc/Weak:** `_refcount`/`_weakcount` in struct. `allocator: 'static'` → Arc = error.

---

## 6. Async & Concurrency

**Async = state machines.** `scan.ts` collects await states, `async-emit.ts` emits poll function. Only vars crossing await boundary get promoted.

**Threads:** `Thread.spawn(fn)` — OS thread, no shared memory. Communication via `channel<T>`.

**Atomic/Volatile/ISR:** `Atomic<T>` for lock-free ops, `Volatile<T>` for MMIO, `@isr("VECTOR")` for interrupts.

**Async try/catch = divert-инфраструктура (#354, #355).** Внутри async try/catch кодген держит `ctx._inAsyncTryCatch = true` + `ctx._asyncTryCatchDivert = 'goto _catch_K | _err_K'` + `ctx._asyncTryCatchK` (id try): каждый throws-await эмитит divert **до** любого чтения `.value` (`if (!self->_await_N._result.ok) goto _catch_K;`), после try — метка `_after_K` (catch-арм fall-through возобновляет выполнение, не `_cleanup`). Bind-слот catch-арма = последний **throws**-await try (не последний await вообще — trailing-таймер/non-throws item не имеют union); выбранный по `actx.awaitMeta` (фильтр `resultCType.startsWith('Result_') && throwsKey`), из него же — `freeFn` через `ensureResultFree`. **Нормализация divert-сайтов (#355):** каждый divert-сайт внутри try регистрируется в `ctx._asyncDivertSites` (`{k, lineIdx, idx, name, indent, stmt}` через `_recordDivertSite`; reset per-function в `_buildAsyncPoll`); после вычисления bindIdx try переписывает свои не-bind throws-сайты в struct move `self->_await_<bind>._result = self->_await_<site>._result; goto <errLabel>` — иначе ранний упавший throws-await уводит в catch при ни разу не запущенном bind-слоте (zero-filled читается как ok=false + пустой payload = garbage-bind и утечка реальной ошибки). Гетерогенные Result-типы среди throws-await'ов одного try → E415. `Promise.all` в try: items пушатся в `awaitMeta`, divert на каждый throws-item (сайт как у обычных await'ов — нормализация едина на уровне try, bind-слот может лежать и вне группы); вне try — autoprop (`_emitAsyncAutoprop`: throws-caller копирует ошибку в `self->_result`, non-throws — legacy bare exit). **#355 п.12:** контракт теперь у обеих форм — деструктурированной (VarDestructArr: awaitMeta пушится всем items) и statement (ExprStmt: promise-all пушит в awaitMeta только throws-items — не ломать try-машинери allSettled/race/any); ГОТЧА групп: items — только прямые вызовы async-фн по Ident (`_awaitItemCallName`), прочее → E415 `_validatePromiseGroupItems` (helpers.ts; все 3 group-пути), биндинг группы в переменную → E415 (tuple-типа нет), race/any/allSettled в VarDestructArr молча дропаются (`if kind !== 'promise-all' return`) — рана в #362; `Promise<T> throws` → `Result_T_Err` (isVoidReturn смотрит на `!innerResultCType`, а не на голое имя `Promise`). `spawn throws T`: worker хранит исход в `env->result`, env не освобождается worker'ом — указатель живёт в state-frame caller'а, join забирает владение; **join наблюдает ошибку (#355 п.13, join-ветка ExprStmt async-stmt.ts):** (а) в try — join-сайт в `_asyncThrowSites` с `value:null` + `errCls:si.throwsTypeName` (errC=`env->result.error`, pre-строк нет): эмит `if (!env->result.ok) { MARKER; free(env); goto divert; } free(env);`, try-эмиттер патчит маркер в `slot = (Result…){.ok=false,.error=env->result.error}` — payload-move в слот, free(env) после — только структура (double free исключён: payload переезжает, а не уничтожается), arm-end free слота освобождает payload; (б) вне try в throws-фн — `self->_result = (sctx.resultCType){.ok=false,.error=env->result.error}` (compound literal полей, НЕ Result-move — value-типы caller/worker могут отличаться) + goto _cleanup / `_done=true; return`; sctx.throwsKey ≠ errCls → E415; (в) вне try в non-throws — E415 (молчаливый дроп запрещён); siteCls throw-сайта = `value?.New ? имя : errCls` (контракт против slotErrCls), слот без New-сайтов берёт класс первого errCls; ГОТЧА sink: Result- и env-typedef spawn'а обязаны идти в одном topLevel-sink — `addTop` с typedef-префиксом кладёт в typedefs-секцию (мержится ПЕРЕД topLevel), а Result throws-фн уже лежит в topLevel → env вставал раньше типа своего поля `.result` = BAD-C (только spawn throws внутри throws-async-фн); `_emitSpawnBlock` для hasThrows шлёт оба в topLevel; класс `T` становится throws-классом (`_walkSpawnThrows` в program.ts — `_new`: пользовательский ctor эмитится целиком как обычный `X_new`, синтез-однострочник только для ctor-less, #355 п.11; `TscError _base`-каскад). **Worker = throws-функция (#355 п.6):** `_emitSpawnBlock` на тело hasThrows-worker'а ставит `ctx._throwsCtx = {resultType, throwsNames:[T], errKey:T, isVoid:true, origRetType:'void'}` + `ctx._usesGotoCleanup = false` (оба saved/restored) — вложенные throw (if/while) и `helper()?` идут штатным visitStmt-путём (раньше только top-level Throw ловился спец-веткой, вложенные падали в `tsc_throw`-abort — для классового payload tsc_throw(String) даже не компилировался; `?` давал E415 «does not declare throws»); спец-ветка top-level Throw удалена, sawThrow-обрезка хвоста сохранена (#354). Пост-патч fnLines переписывает throws-выходы в канал worker'а: форма 1 — строка `return (Result_…){…};` → `env->result = …; return NULL;` (splice, indent сохранён, строка уже кончается на `};` — без доп-точки с запятой); форма 2 — однострочный if-exit `if (!_res_N.ok) { return (Result_…){…}; }` → inline-замена + regex-хвост `; return NULL; }`. Happy-завершение без throw пушит маркер `env->result = (Result_…){.ok=true}` (env malloc'ится необнулённым — join читал бы мусор). Общий хвостовой `return NULL` эмитится только если последняя строка тела — не `return NULL;` (иначе дубль после переписанного exit; регресс ловится 11-concurrency/thread-throws). **Контракт класса throw (общий, control-flow.ts case 'Throw'):** `tc.throwsNames.includes(errClass)` — иначе E415 «thrown class 'X' is not covered by 'throws …'» — покрывает sync-функции И worker'ы (sync-рана: чужой класс → indexOf=-1 → `_Err_OtherErr`-undefined = BAD-C). ОТКРЫТАЯ рана: промоутенные async-локалы (`self->…`) не капчурятся `_collectFreeVars` в env worker'а → голое имя = undeclared BAD-C (отдельная issue). **Throws-класс контракт (#355 п.2):** класс ошибки callee обязан покрывать caller'а по точному имени (inheritance-aware — follow-up). Sync: `_wrapErrForCaller` (control-flow.ts) — непокрытый класс → E415, union-callee допустим только в идентичный union caller'а (тот же состав и порядок = один C-тип; `_normErrName`/`_errTypeName` хелперы для Error→TscError); `_emitCatchBodies` (match.ts) — catch-тип валидируется против `_resultErrTypes` callee, multi-catch arm-индекс = `indexOf` класса в union (НЕ позиция catch — перевёрнутый порядок давал invalid C). Async: async-emit.ts флэттит throws-union (Error→TscError) и даёт E415 при >1 классе (bind-машина одно-классовая); `_emitAsyncAutoprop` проверяет throwsKey caller vs callee (non-throws caller больше не глотает ошибку); async catch-param нормализуется и сверяется с bindSub.throwsKey; try-no-catch — bindSub.throwsKey vs selfCtx.throwsKey. Throws-конструкторы — только один message-аргумент: лишние аргументы E415 (Throw-эмиссия control-flow.ts + new-expr.ts; раньше молча терялись; кастомные поля с инициализацией — follow-up). **Синхронный throw-divert (#355 п.5):** `_emitAsyncThrowStmt` (async-stmt.ts) — единая точка throw-эмиссии в async (рег-ветка, `_emitAsyncRegStmt`, и control-flow `case 'Throw'` при `_inAsyncFunc` — вложенные throw в if/while приходят туда через visitStmt); возвращает boolean: divert → false (`actx.terminated` НЕ ставить — иначе implicit done не эмитится и SM зацикливается), propagate → true. Внутри try: эмитит errC + уникальный маркер `__TSC_ASYNC_THROW_K_N__` + `goto errLabel`, сайт в `ctx._asyncThrowSites` (reset per-function); try-эмиттер после вычисления слота патчит маркер через `findIndex(l => l.includes(marker))` (lineIdx ненадёжен — tmp-массивы/splice сдвигают) в `slotRes = (Result_void_Cls){.ok=false,.error=errC};` с сохранением indent. Слот ошибки try: bind-слот если есть throws-await; иначе локальный `Result_void_<Cls> _try_err_<K>` — typedef через `emitThrowsResultTypedef(sink:'topLevel')` + `ensureResultFree` (второй НЕ эмитит typedef), объявление splice'ится на bodyStart ПОСЛЕ divert-патча; если bodyStart за `case`-меткой — вставить `;` (C11: label не может предшествовать declaration; gcc принял как расширение, strict — нет). SlotErrCls-контракт: класс throw-значения (`Error`→`TscError` ок) и catch-тип обязаны совпадать со слотом, иначе E415. Вне try: throws-фн — `self->_result`-копия + `_emitLiveSlotFrees` + cleanup-выход; non-throws — E415. **Dead-catch:** catch не эмитится вовсе, если try не может упасть (нет throw-сайтов и ни один await-callee не throws) — finally-only. **Регистрация классов:** `_walkThrowCatchClasses` (program.ts, после `_walkSpawnThrows`) — `throw new X`/`catch (e: X)` делают X throws-классом ТОЛЬКО в async-контексте: async-фн/метод/Arrow/FuncExpr по `async`-флагу (Method — `modifiers.includes('async')`), top-level — при наличии top-level await (`_hasTopLevelAwait`, не спускается в функции). Sync-код НЕ регистрирует — иначе класс уходит в throws-модель (TscError _base + однострочный X_new) и теряет тело конструктора: регресс 07-classes super-msg/extra-fields (`self.code = 42` молча пропадал). Спека: 10-async-ownership.md §7.7/§7.8, 09-errors.md §throw/§try-catch/§propagate, 09-cleanup.md «Каскад владения». Follow-up дыры — в issue #355; смежные раны вне скоупа: sync try{throw}catch в non-throws фн (тихий мусор вместо C), `new ErrA(...)` не-registered класса вне async — `{0}` без message. **Await в finally (#355 п.3):** все 3 позы эмиссии finally (dead-catch/finally-only, err-копия после `_err_K:` и happy-копия после `_after_K:` no-catch try, копия после try с catch) зовут `ctx._emitAsyncStmt` — НЕ sync `visitStmt` (раньше `await sleep(5)` в finally становился голым `tsc_sleep_awaitable(5);` — без слота, poll и ok-check). `_collectAwaitStates` (scan.ts) обходит `s.finally` — поля SM struct для finally-await'ов объявляются. No-catch try: propagation в `self->_result` идёт ДО эмиссии finally (локальный `_try_err_K` не живёт через remount poll), затем err-копия finally на отступе I+'    ', exit, rollback `actx.awaitIdx`/`actx.awaitMeta.length` к сохранённым до err-копии значениям → happy-копия finally переиспользует те же `_await_N`-слоты (пути взаимоисключающие; nextCase НЕ откатывается — уникальные метки). Implicit done: `_buildAsyncPoll` при `!actx.terminated && sc.hasThrows && sc.resultCType` пишет `self->_result = (Result_...){.ok = true}` — иначе zero-union читается caller'ом как провал. **Ранние выходы из catch-арма (#355 п.4):** слот живёт в `_resultSlotStack` только на время эмиссии catch-тела; ВСЕ ранние выходы флашат его через `_emitLiveSlotFrees` перед goto/return (вне арма стек пуст → no-op, ok-слот → tag-checked no-op): return (было, #354), break/continue — и sync-ветки control-flow.ts (async-стек-ветки Break/Continue), и async-ветки `_emitAsyncStmt`; `catchEndsControl` = Return|Break|**Continue**|Throw — arm-end free не эмитится мёртвым кодом после goto. **Switch в async (#355 п.4):** `_emitAsyncRegStmt` принимает `actx` и маршрутизирует Switch → `_emitAsyncSwitch` (if/else-форма; синхронный C-switch через visitStmt подменял break-в-кейсе async-меткой цикла и ломал ЦИКЛ вместо кейса). Continue-в-кейсе берёт метку из `ctx._asyncContinueStack` (+flush) — старый lookup `actx.loopLabels` был мёртвым полем async-пути (никто не пушит) и continue глотался молча; labeled break/continue — `goto <label>_break/_continue` + flush.

---

## 7. Runtime (`runtime.h`)

Single-header C library. Key components: `String` (ARC), `Array_T` macros, `TscMap_K_V`, `opt_T`/`Result_T_E` structs, `tsc_arc_*`, `tsc_closure`, `tsc_format_double`, `tsc_out_*`/`tsc_err_*` Writer-семейство (консоль-транспорты: desktop FILE*, AVR UART, arm semihosting, retro-дефолты — SGDK kprintf / Z88DK stdio / документированный discard — PLAN-IO, см. §21; printf в рантайме больше не линкуется).

**Platform headers:** `runtime_wasm.h` (target wasm), `runtime_{nes,genesis,spectrum,dos,ps1,ps2}.h` (пока не подключаются кодом), `avr/` helpers. **Std headers:** `std/*.h` (fs, net, ws, hal, regex, etc.).

Выбор хедера в `#include` (первая строка C): поле профиля `runtimeHeader` (только простое имя файла, паттерн-валидация в `parsePlatformDecl`, #277) → дефолт `runtime_wasm.h` для target wasm → `runtime.h`. Встроенный spectrum-профиль `runtimeHeader` НЕ задаёт — `runtime_spectrum.h` ещё стаб (~48 строк, не самодостаточен против runtime.h).

**14 profiles:** desktop, avr, avr-heap, avr-coop, arm, nes, spectrum, genesis, ps2, dos, wasm, wasm32, android, ios (#283; android/ios существуют и как пакеты `@tsclang/{android,ios}`). Capabilities: `bits`, `fpu`, `allocator`, `async`, `usize`, `defaultNumber`, `posix`, `runtimeHeader`, etc. Профиль из `tsc_packages/@scope/name/index.d.tsc` перекрывает built-in (#264).

---

## 8. Current State

### Tests: 3055 case corpus (3055) + spec-suites + 323 engine self-tests (315 passed + 5 xfailed + 2 xpassed + 1 skipped)

**Case corpus:** 3055 runner-checks green / 0 красных (чистовый прогон волны #461→#314 2027-01-02 = 3055 passed + 8 skipped — все 16 секций + book ✓; по секциям: 02:161, 03:615, 04:302, 05:61, 06:157, 07:105, 08:359, 09:194, 10:267+1skip, 11:52, 12:35, 13:228+4skip, 14:422+3skip, 15:25, 16:66, book:6; волна: #461 console-print enum, #342, #335, #339, #337, #336 stack-env, #340 DMA, #338 net multiplexing, #333/#470 var-TDZ + template-E122, #314 add-audit, #464 iife-casts — механика в соответствующих §; исправление фантомов синка 96d2d966: его 3090 passed + 9 skipped и строки 08:363/14:456 — надувка наивной substring-разбивки прогона (кейсы console-avr/global/time, reactive-optimize гнались в двух частях и дублировались: 08 +4, 14 +34, 9-й скип — дубль log-multi); готча Windows: первый чистовый прогон 06 молча недосчитал 3 iife-кейса (разовый readdir-глюк), повторный прогон стабильно 157; скипы окруженческие, не баги кода: ndk-clang ×2 (10-async android-main, 14-stdlib console-android/log-multi), needs-tools ×4 (13-build: avr-gcc/avr-objcopy, emcc, xcrun/vtool ×2), скелеты ×2 (14-stdlib string/{fromCharCode,search} — expected.out без expected.c); прогон (40) 2026-12-18 = 2825 — все 16 секций + book; декабрьский кластер массивов закрыт одной сессией, 4 ишью: #426 e41aacfb (bare install/update exit 1 на registry-unknown fresh dep — оба silent-скипа syncFromManifest/bare-update, 13-build 225✓), #421 659c1ee0 (sort/reverse/fill в expression-позиции: GNU statement expressions `({ ... *_a_; })` возвращают receiver — см. §79), #415 3a877c3f (push spread → runtime copy-loop, E425), #422 a8ed1f74 (E426 — рост-мутаторы на не-владеющих данных, см. §79); +19 кейсов за сессию: 08-collections +13 (push-spread ×4+1E, sort/reverse/fill-chain ×5, err-range ×3, slice-push-owned), 10-async +1E, 13-build +2E (cli-фаза), 14-stdlib +2E; по секциям: 02:161, 03:601, 04:241, 05:61, 06:140, 07:105, 08:318, 09:156, 10:236+1 skip, 11:52, 12:33, 13:225+4 skip, 14:399+3 skip, 15:25, 16:66, book:6; (прогон (39) 2026-12-18 = 2795 / 1 красный (#426, закрыт e41aacfb выше) — все 16 секций + book, очередь дешёвых ишью #291→#285→#308→#306 (+2 follow-up-фикса регрессий резолвера)→#297, коммиты b166eac2..5ab5f2e7: +8 кейсов — 08-collections/arrays push-literal ×3 [#R, #291], 12-modules/import dot-tsc-suffix [R] + err-unresolved-{relative,package} [E, #306], 12-modules/entry-point err-explicit-main-call [E E424] + main-call-from-fn [R, #297], 14-stdlib/console log-usize-promotion [R, #285], 14-stdlib/url for-of-standalone-params [R, #308]; 10 старых кейсов с анти-паттерном top-level `main();` переписаны + 5 инлайн-фикстур spec-тестов (bundle-e2e/reference-platform); попутно оформлены #422/#423 — capacity-инвариант дыры из разведки #291, #424 — интерполяция шаблонных строк (тот же класс usize-порчи, что #285), #425 — ложный E123 на `function foo` + `export { foo }` specifier-стиль; 13-build/install/sync-from-manifest — детерминированная регрессия #417 (0517b135, оформлено #426): isRegistryManaged-гейт в syncFromManifest скипает fresh-зависимость, неизвестную MOCK_REGISTRY («'otherlib' skipped»), exit 0 при неустановленной зависимости; атрибуция доказана прогоном на родителе 0517b135 (зелёный); #417 гонял только engine-сьют cli, не корпусную фазу 13-build; УРОК ac5fe923: заявленный счётчик фазы сверять с ФАКТИЧЕСКИМ числом кейсов фазы — «12-modules 30» (фактически 32) и «14-stdlib 379» (фактически 397+3) дважды прятали регрессии импорт-резолвера, пойманные только полными прогонами фаз; между прогонами (38) и (39) корпус также рос от чужих коммитов 17–18 декабря (#414, #249, #418, #417, #253, #214, #235) — дельта 2762→2795 атрибутируется по коммитам; (прогон (38) 2026-12-16 = 2762 — все 16 секций + book, #404 запись в элемент `arr[i]=v` (+7 кейсов 08-collections/arrays: cap-index-fill-{i32,string,class,field} [R] + append-at-length-string [R] + cap-index-replace-string [R] + cap-index-oob-write [E E405]; 08:283→290, 13:210→218; интерцептор `tsc_array_set_checked_<T>` + append-идиома + zero-fill `_tsc_arr_data_alloc` — механика в §69; попутно вскрыты #407 concat fresh-RHS leak и #408 push double-eval); по секциям: 02:161, 03:601, 04:236, 05:61, 06:140, 07:100, 08:290, 09:156, 10:233, 11:52, 12:28, 13:218, 14:393, 15:25, 16:62, book:6; прогон (37) 2026-12-16 = 2747 — все 16 секций + book, #398 доделка Ш1–Ш4 (+8 кейсов 10-async: Ш1 sleep-real-elapsed; Ш2 state-machine/extern-{await-stmt,args-expr}; Ш3 promise-guard/repeat-await-string + перевёрнуты в [R] repeat-await-stored и promise-alias/alias-deferred-double с новыми err-версиями под переписанный E415; Ш4 mixed-consumption E415 err-{item-after-direct,direct-after-item} + err-double-item + первый W006-кейс async/warn-async-recursion; 10:225→233; реальный sleep + extern-poll контракт + slot-sharing repeat-await — механика в §67); по секциям: 02:161, 03:601, 04:236, 05:61, 06:140, 07:100, 08:283, 09:156, 10:233, 11:52, 12:28, 13:210, 14:393, 15:25, 16:62, book:6; прогон (36) 2026-12-16 = 2739 — все 16 секций + book, #382 Ф4 (+11 кейсов 10-async/async-method: 6 [R] + 5 [E]; +1 переписан eager-await/err-then-chain-direct под новый текст E415; 10:214→225 с gcc; async-методы = state-машина `C_m` + `C *_this` в кадре — механика в §66); по секциям: 02:161, 03:601, 04:236, 05:61, 06:140, 07:100, 08:283, 09:156, 10:225, 11:52, 12:28, 13:210, 14:393, 15:25, 16:62, book:6; прогон (35) 2026-12-16 = 2728 — все 16 секций + book, #398 Ф3/4 (+10 кейсов 10-async/promise-all: 6 [R] + 4 [E]; 10:204→214 с gcc; eager-items в Promise.all = slotOf-развязка слот/позиция + extraction в точке — механика в §65); по секциям: 02:161, 03:601, 04:236, 05:61, 06:140, 07:100, 08:283, 09:156, 10:214, 11:52, 12:28, 13:210, 14:393, 15:25, 16:62, book:6; прогон (34) 2026-12-16 = 2718 — все 16 секций + book, #398 Ф3/3 (+10 кейсов 10-async/promise-alias: 6 [R] + 4 [E]; 10:194→204 с gcc; stored-алиасы Promise = struct-копия + наследование записи реестра — механика в §64); по секциям: 02:161, 03:601, 04:236, 05:61, 06:140, 07:100, 08:283, 09:156, 10:204, 11:52, 12:28, 13:210, 14:393, 15:25, 16:62, book:6; прогон (33) 2026-12-16 = 2708 — все 16 секций + book, #398 Ф3/2 (+10 кейсов 10-async/promise-executor: 5 [R] + 5 [E]; −1 легализован eager-await/err-executor-await; 10:185→194 с gcc; 14:394→393 — окруженческий ndk-скип console-android/log-multi; new Promise<T>(executor) = синхронный executor: settle-решётка + инлайн-эмиссия — механика в §63); по секциям: 02:161, 03:601, 04:236, 05:61, 06:140, 07:100, 08:283, 09:156, 10:194, 11:52, 12:28, 13:210, 14:393, 15:25, 16:62, book:6; прогон (32) 2026-12-16 = 2700 — все 16 секций + book, #398 Ф3/1 (+11 кейсов 10-async/eager-await: 6 [R] + 5 [E]; −1 легализован promise-guard/err-await-eager-promise; 10:175→185 с gcc — включая неучтённые Ф2 +11; eager await = извлечение значения Promise.resolve без state-слота — механика в §62); по секциям: 02:161, 03:601, 04:236, 05:61, 06:140, 07:100, 08:283, 09:156, 10:185, 11:52, 12:28, 13:210, 14:394, 15:25, 16:62, book:6 (14:393→394 и 10:164→175 — пересчёт: прогон (31) строку после Ф2 не обновлял); прогон (31) 2026-12-16 = 2678 — все 16 секций + book, #399 stage 3 (+22 кейса 14-stdlib: arena 15 + heap/pool ctor-arg 2 + drop-matrix 5, 14:371→393; Arena stdlib + @arena(name) + double-eval ctor-args фикс — механика в §59); прогон (30) 2026-12-16 = 2656 — все 16 секций + book, #399 stage 2 (+28 кейсов 14-stdlib: drop-matrix 16 + alloc-universal 12, 14:343→371; drop()/death points/@alloc — механика в §58); прогон (29) 2026-12-15 = 2628 — все 16 секций + book, stage 1 (representation-only, реген goldens); #397 закрыт (2026-12-15 — порядок объявления @heap-класса-элемента не влияет на pointer-форму `Array_X`: Phase A-реестр `ctx.classes` заполняется в порядке исходника, поле `kids: Item[]` резолвится ДО регистрации `@heap class Item` → TypeRef-ветка resolveType отдавала value-форму → тайпдеф пёкся `Item *data` против pointer-пары use-сайтов #361 = invalid C; фикс: новый экспорт `_isHeapClassName` (types/helpers.ts; запись реестра авторитетна, fallback — препроход `_userClassPre` #359, идиома `entry?._isHeap ?? pre?.isHeap` как `_nullableUserClassFieldPtr`) в 4 точках: `_arrIdentToCType` + `_arrayElemIdent` (раундтрип идент↔C-тип), resolve.ts TypeRef (`${cname} *` до регистрации — единственная точка, где тайпдеф безвозвратно запекается), infer.ts Array_T-элемент; эмиссия макросов СОЗНАТЕЛЬНО не тронута — ленивая, к use-сайту элемент уже зарегистрирован (#390 ensure-first); 04:235→236; механика в §55), #390 закрыт (2026-12-09 — каскадный free-макрос массива при ПОЗЖЕ объявленном классе-элементе: premise issue устарел после #394 (элемент уже зарегистрирован к моменту запекания макроса), реальная дыра — array-field ветка `_ensureClassFree` звала `_ensureArrayFreeMacro` напрямую, минуя ensure-first гейты → `_classFreeFn` ещё null → raw-макрос → утечка строк элементов; фикс: ensure-first на входе `_ensureArrayFreeMacro` (единая точка, все call-сайты) + `_fwdDeclFreeIfPending` forward-прототипы взаимных циклов `A { bs: B[] }`+`B { as: A[] }`; 04:233→235; механика в §53; попутно вскрыт #397 — @heap-класс-элемент, объявленный позже массива → value-form typedef `X *data` вместо `X **data` = invalid C, закрыт 2026-12-15, см. §55), #394 закрыт (2026-12-09, 5a0c4713 + 48da2e91 + 59570e1e + 92ab8c94 — universal drop + universal array ownership: Ф1 — universal literal heapification (стейджинг `_lit_N` → `_tsc_arr_data_alloc` + memcpy, capacity=0 только у non-owning range-views), owning-slot retains, top-level split-init, Arc<T>-field mechanics + primary-slot death convention; Ф2 — by-value `Array_T`-параметр = owned-локаль callee (free на каждом выходе, `return a` подавляет, caller затирает источник; E007/E009/E003 для field/elem/const-источников, escape `.slice()`/`.clone()`), call-result death sites `_callReturnsOwnedArray`, async-литералы `static inline Array_T _arrlit_N(void)`; Ф3 — `X_destructor`/`_ensureHeapDestructor` ликвидированы, единственная drop-функция `X_free` с правилом «пустое тело → нет функции и нет вызова» (`_heapDeathDrop` для точек смерти), вывод байт-в-байт прежний; #395 закрыт — растворён в Ф3; механика в §52), #396 закрыт (2026-12-08, f9a54d81 — String field/array-element assign удерживает retain только для заёмного RHS: общий `_rhsIsBorrow` (Ident/Member/Index; Ternary per-arm), смешанный тернарник в String-слот реифицируется if/else по веткам, 21 expected.c регенерирован (no-op retain на литералах); механика в §51), #392 закрыт (2026-12-08, 2a214438 — @heap `X_destructor` каскадирует nullable-класс поля: собственная union-shape проверка в `_ensureHeapDestructor` (`_nullableUserClassFieldPtr` не годится — исключает @heap-inner), forward-прототипы для взаимных циклов через `_heapDestructorDone`, block-exit освобождает корни — отдельные field-entry free @heap-владельцев убраны (двойной free); механика в §50), #391 закрыт (2026-12-08, 86301413 — inferred Arc-биндинги владеют ссылкой: fresh-owned Call-источники (fn returnType Arc / structuredClone / .clone()) получают release-cleanup, let-копия retain, C-const подавлен; механика в §50), #389 закрыт (2026-12-08, 37187fa9 — массив/числовые литералы в method-call аргументах типизируются по типам параметров: `argsToC` paramTypes + `_methodParamTypes`; механика в §50), #387 закрыт (2026-12-08 — deep clone @heap (f6ef8bb2) + Arc (ff42ddd7): указательная форма `X_clone` — tsc_malloc/tsc_arc_alloc + копия полей + сброс ARC-заголовка (refcount=1/weakcount=0), роутинг .clone()/structuredClone/X*-элементные массивы, гейт E025; механика в §49), #388 закрыт (2026-12-08 — self-ref/generic массив-поля: forward-typedef `_ensureForwardDeclForArrayElem`, каскадный free-макрос через `_classFreeStack`, параметр-массив в поле = heap-copy с retain, mono default-ctor/E415; механика в §48), #385 закрыт (2026-12-08 — контракт move-методов: модификатор = единственный маркер, self by value + `A_free(&self)` на выходах, receiver-marking E002/E016/E003/W008 + zero-out, E007/E009 field/element receivers, stmt-pos temp+free, E412 `move new`/@heap/`return this` с owned-полями; механика в §47; 07:90→97, 2 golden отмигрированы — move-method, method-param-forward), #386 закрыт (2026-12-08, eaedb04b — массив-поля: `X_free`-каскад `Array_`-полей, heap-or-zeroed инвариант, перехватчик `o.arr = …`, push на поле; механика в §46), #384 A1-A3 закрыты (2026-12-08 — E007/E009 полей/элементов в move-позициях, Clone-гейт `implements` + выведенный `X_clone`/E025, E007/E009 массив-полей и вложенных элементов + cleanup получателя; механика в §43-§45); skips окруженческие 10-async 1×/13-build 4×/14-stdlib 3×; счётчики и «Всего» синхронизированы с фактами цельных прогонов — таблица INDEX обновлена; сводке по подсекциям НЕ верить — substring-цикл даёт двойной счёт, эталон только цельный прогон секции). #361 закрыт (2026-12-07): Array<@heap> pointer elements — каноническая пара `Array_X`/`X *` (две точки нормализации `_arrayElemIdent`/`_arrIdentToCType`, раундтрип в 6 сайтах), heap free-каскад (`X_destructor` + `tsc_free` + NULL-guard + owning-capacity>0), push = move (E002/E003/W008, `n = NULL`), индексация → `X *` → `->`-доступ, попутно toString-алиасы usize/u8/u16/u32/i8/i16/char/f32 на существующие runtime-хелперы (механика в §42); +8 кейсов 08-collections/arrays (08:268→276), удалён устаревший err-array-of-heap-class/E416 (07:84→83). #360 закрыт (2026-12-07): Array_ move semantics — let-copy/reassign/аннотированный decl = move + zero-out + перенос cleanup (`tryArrayMoveDecl`, `_arrayCleanupTransfer`, assign-ветка), litHeapify алиасов по цепочке (`let b = a; b.push()` heapify-ит корень); call-args — caller-owned (спека выровнена с реализацией); механика в §41; +8 кейсов 08-collections/arrays (08:260→268). #359 п.1 закрыт (2026-12-07): nullable-поле юзер-класса → `X*` heap-indirection — строгий классификатор + peek-до-resolve + pre-scan + free-каскад + E422/E423 (механика в §40); +5 кейсов 07-classes (07:79→84). #356/#357/#358/#359 п.2-п.3 закрыты (прогоны 15-17, механика в §35-§39): sync try/catch goto-модель + multi-field throws-ctor + наследуемое покрытие, async union throws (union-слот try, multi-arm tag-диспетчер), spawn-capture полей state-frame, E130 unknown member с did-you-mean, @heap field-ownership (`_handleHeapFieldAssign`, счётчик `tsc_debug_live_heap`). #375 закрыт (2026-12-06): обе раны — struct-typedef'ы классов теперь топологически сортируются по value-рёбрам E129 (при валидном порядке исходников вывод байт-в-байт прежний), `throw a.err` (Member/Index-borrow) — retain-copy `_thrown_N` + flush слотов/Arc'ов до записи в Result, multi-throw — tagged-union temp + E415 (механика в §33); +2 кейса 09-errors/cleanup/{err-class-value-field-order, throw-arc-field} (09:127→129), 2 expected.c регенерированы (throw-arc-field, mx-sync-rethrow-array-elem). #374(a)(b) закрыты (2026-12-06): `if` в теле async-функции получил честную async-эмиссию + E415 на await-в-ветви (механика в §33); +2 кейса 10-async/async-fn (10:122→124), 26 expected.c переведены на новую эмиссию. #372 закрыт (2026-12-05): ранние выходы из Arc-extraction happy-блока больше не текут — реестр `_arcLocalStack` + `_emitArcLocalReleases` на return/throw/break/continue/пропагации (механика в §32); +3 кейса 09-errors/cleanup/arc-value-slot-early-{return,throw,break} (09:124→127); хвостовой release подавляется при безусловном завершении блока (`_stmtTerminates`). #373 (goldens, 2026-12-05): 13-build/strict/safe-math — 7 expected.c устарели после #371 (retain в X_new/super не отражён; изоляция stash'ем подтвердила: регресс не от #372) — обновлены механически, секция 205✓. #369 закрыт (2026-12-05, 9368ed67): `extends Error` вне throws-контекста получает полную ownership-механику — `isThrowsClass = !!throwsInfo || superClass === 'Error'` в `_classEntry` (весь `_base.message`-механизм: `_free`, member-роутинг, retain-каскад); буквальный `extends Foo`-сценарий из тела issue недостижим (E416 запрещает не-Error базы); синтез `X_new(String msg)` для ctor-less классов по pre-scan `_ctorCallClasses` (`new X(msg)` call-sites — аргумент больше не дропается `{0}`); 0-args `new X()` → brace-литерал `{0}` (message = NULL string), НЕ `X_new()`; follow-up #371 (UAF `new ErrClass(concatExpr)` — steal-контракт `X_new` против temp-release аргумента вызова); механика в §31. #370 закрыт (2026-12-05, 307059cf): Arc-значение в value-слоте `Result` — extraction = move без retain (retain/release-пара отвергнута дизайном): 5 точек фикса (try-extraction, try-без-catch, `?`-поза VarDecl, auto-propagate, dropped-поза), helper `_arcValueSlotInner` (голый `T *` где `T ∈ ctx.classes` = Arc-слот; Ref/Mut дают квалифицированные формы и не матчатся), mutable-биндинг + `->`-роутинг, ровно один `tsc_arc_release`; runtime-зонд `tsc_debug_live_arcs()` (зеркало `tsc_debug_live_strings`); +3 кейса 09-errors/cleanup/arc-value-slot*; 07:59→61, 09:119→122, итог 2375→2378; механика в §31. #363/#364 закрыты (2026-12-05, 916ea64e): per-specialization эмитция static/hash map (`embedded-collections.ts`), String-ключи через `tsc_string_eq`, E418 (несравнимый ключ static Map / не-String ключ HashMap до E304-шлюза / inline-StaticMap мутаторы), backward-shift delete HashMap, AVR-фикс `tsc_djb2` PROGMEM (`_tsc_str_get`); +8 кейсов (14-stdlib: embedded hashmap-string-value, hashmap-delete-cluster, err-hashmap-nonstring-key, err-staticmap-inline-{set,has}; allocator-static static-map-{mutators,string-set-get}, err-static-map-uncomparable-key), 6 expected.c регенерированы; 14:329→337, итог 2365→2373; механика и PROGMEM-готча — §30. #365 закрыт (2026-12-05): promoted static-глобали — обе дыры split-init закрыты в гейте top-level/dispatch.ts (`_isNewRuntimeInit`): (1) `new` runtime-API без аннотации (Channel/Signal/Map/Arc/…) и (2) `new` юзер-класса с ctor/throws/runtime-дефолтами полей (concat/вызовы; `ClassMetaField.init` читается структурным кастом — поля init в мета-типе нет, прецедент RtClassField) теперь дают zero-init decl + runtime-присваивание вместо невалидного `static X x = call()`; исключения гейта: Readonly-распаковка рекурсивно, `new Atomic/Error` с Literal-аргументом (константный compound literal), Channel при allocator:"static" (BSS-ring #330 — константный init), pool → E415, @heap-класс → #368 (закрыт, см. ниже); ГОТЧИ Phase A.0: гейт работает ДО Phase A (регистрация классов) и ДО Phase B — вывод типа zero-decl без typeAnn через `_inferNoPull` (sym.ctype → pending AST returnType), НЕ через inferType(Call): последний дергает tryPullPendingFunc → тело эмитится в пустой реестр типов + меняет порядок C (регресс early-call-zero-init пойман полным прогоном 06); присваивание braced-list оборачивается compound literal `(T){...}` — включая tsc_signal_create_* (это МАКРОСЫ-брейсед-литералы std/reactive.h, не функции); vardecl define при `!init` проставляет wrapper-флаги по ctype-префиксу (`_isChannel/_channelInner/_channelIdent`, `_isSignal/_signalElemType`, `_isAtomic/_atomicInner`) — без них методы .send/.get/.load дают точечный C (резолв ТОЛЬКО по флагам); ensureSignalCType эмитит typedef безусловно-идемпотентно (раньше гейтился `_stdReactiveImported` — в Phase A.0 false, typedef терялся); ensure-паттерн (`_emittedChannelTypes`/`_emittedSignalTypedefs`/`_emittedAtomicTypes`) теперь и в Atomic/Channel/Signal special-cases vardecl; +5 кейсов (03-types/type-inference/static-promoted-call, 07-classes/classes/{static-promoted-ctor, static-promoted-runtime-default (meta.json allocator:static — W017 гейтится не-static)}, 11-concurrency/channels/static-promoted-split-init, 14-stdlib/reactive/signal-static-promoted); 03:600→601, 07:54→56, 11:50→51, 14:328→329, 16:50→62 (16 пересчитан фактом прогона); спека 06-functions.md — раздел «Split-init: что считается „неконстантным"». #368 закрыт (2026-12-05): promoted static `new @heap`-класса — честный split-init вместо невалидного `static *_heap_0 = ...`-мусора: гейт `_isNewRuntimeInit` возвращает true для `cls._isHeap` (malloc+temp = runtime по определению); `_deferredStaticInits` стал `Map<Stmt, string[]>` — heap-new пушит temp-последовательность в lines-буфер вызывшего (new-expr), dispatch собирает `_initStmts` и кладёт [temp-строки…, присваивание] с flush через push(...) в 3 сайтах (deferred/libInit/mainStmts); temp `_heap_N` — локаль init-скоупа; zero-decl `X *n = NULL` и infer `X *` уже были (#365); ГОТЧИ fwd: парсер `_fwdNeeded` не понимал pointer-декларатор (`Node *n` — имя сразу после `*` без пробела → матч падал → fwd оставалась дублем) — `\s*\*?\s*` перед именем; declRe-зона `[^;=]*?` покрывает `*` декларатора; деструктор @heap-класса с string-полем НЕ эмитится для static-глобали — lifetime программы, drop-точек нет; раннее чтение указателя до init-позиции видит NULL; +3 кейса 07-classes/classes/static-promoted-heap-{new,string-default,ctor}; 07:56→59, итог 2362→2365; спека 06-functions.md — тот же раздел. #350/#351 закрыты верификацией (компилятор не менялся, 2026-12-04): обе раны уже покрыты #354/#355 — sync-флаш живых catch-слотов на ранних выходах (`_resultSlotStack`/`_emitLiveSlotFrees`), async arm-end free + resumption, autoprop payload-move в `self->_result`, ранние выходы из async-арма (#355 п.4); все 34 matrix-кейса [R] зелёные с after=0 (5 async + 3 контейнера + finally-no-catch дополнительно проверены рантайм-репро через msys2-gcc), matrix/NOTES.md синхронизирован с фактом; audit-пункты закрыты: unwrap-VarDecl ok-arm scope-exit (репро чередованием ok/fail), `_cleanup`/`_await_N._result.error` (репро bare throws-await autoprop), spawn env-retain (by evidence зелёной join-матрицы #355 п.13); остаётся catch-param вне move-tracking; счётчик без изменений 09:119. #355 п.13: `join()` наблюдает ошибку spawn — три маршрута: (а) join в try — маркерный механизм throw-сайтов расширен join-сайтами (`value:null` + `errCls:si.throwsTypeName`, errC=`env->result.error`): try-эмиттер патчит маркер в `slot = (Result…){.ok=false,.error=env->result.error}` — payload-move в слот (bind-слот или локальный `_try_err_K`), `free(env)` после — только структура, arm-end free освобождает payload; (б) join вне try в throws-фн — payload-move в `self->_result` compound literal'ом (НЕ Result-move: value-типы caller/worker могут отличаться) + раскрутка (goto _cleanup при hasCleanup, иначе `_done=true; return`), класс spawn'а ≠ sctx.throwsKey → E415; (в) вне try в non-throws фн — E415 «join() would drop the error» (молчаливый дроп payload запрещён; mx-spawn-throw-observed перевёрнут из CURRENT-FACT-пина в [E]); siteCls-контракт throw-сайтов (value?.New → имя класса, иначе errCls) + slotErrCls-фолбэк по errCls после New-скана; попутная рана П6 — sink env|Result: `addTop` с typedef-префиксом кладёт в typedefs-секцию (мержится ПЕРЕД topLevel), а Result throws-фн кладётся в topLevel → env-структура spawn'а вставала раньше типа собственного поля `.result` = невалидный C (проявлялось только spawn throws внутри throws-async-фн — join раньше не читал env->result); фикс — единый topLevel-sink в `_emitSpawnBlock` для hasThrows (Result через `emitThrowsResultTypedef(sink:'topLevel')` + env в `ctx.topLevel.push`); +4 кейса 09-errors (join-try/join-propagate/join-happy [R] + join-errclass [E]), 3 matrix + 3 throw теста переписаны под наблюдение (payload-freed/skips-rest/nested-throw-spawn/propagate-spawn/nested-throw-spawn-happy), thread-throws expected.c регенерирован (только перестановка typedef'ов); 09:115→119. #355 п.12: группы Promise — три раны закрыты: (а) `Promise<T> throws` деградировал в `Result_void_Err` (isVoidReturn в async-emit.ts считал ЛЮБОЙ `Promise` void-возвратом — `.value`-чтения = BAD-C; теперь void только при `!innerResultCType`, т.е. `Promise<void>`; голая `T`-форма не задета); (б) statement-форма `await Promise.all([...])` (wait-all без захвата) реализована в ExprStmt-группе async-stmt.ts — раньше проваливалась в generic single-await (`undefined(...)`-poll + null_state = BAD-C): notDone-гейт + failure-цикл по контракту деструктурированной формы (в try — divert + awaitMeta-регистрация для bind-слота, вне try — autoprop; allSettled/race/any `.ok` не трогают — их контракты); (в) не-Ident items (метод-вызовы `l.load()`, promise-переменные) и биндинг всей группы в VarDecl — E415 через общий helper `_validatePromiseGroupItems` (helpers.ts; вызывается во всех group-путях: VarDecl race/any, VarDestructArr, ExprStmt) — раньше items молча пропускались группой (нет слота → нет poll → зависание/BAD-C), VarDecl-форма давала generic-мусор; фичи = issue #362 (method-state typing, stored-promise awaitables, tuple-биндинг, race/allSettled в деструктурированной форме); +6 кейсов 10-async (async/promise-annot-throws [R], promise-all/{err-vardecl-form, err-method-item, err-promise-var-item} [E], stmt-await-{throws-outside-try,in-try} [R]); 10:116→122. #355 п.11: throws-класс с пользовательским ctor — синтез `_new` больше не затирает конструктор (раньше: однострочный `X_new(String msg)` в typedefs + call-site с реальными аргументами = невалидный C; теперь ctor → общий путь `emitMethod(name:'new')`, синтез только ctor-less, isThrowsClass-спец-ветка методов удалена; механика в §6); 58 expected.c регенерированы (09 ×50, 11 ×1, 13 ×7 — классы `AppError extends Error {constructor(msg){super(msg);}}`: однострочник → многострочный `self` + перестановка из typedefs в fn-область); +2 кейса 10-async/promise/{throw-class-custom-ctor, throw-class-multi-arg-ctor} [R]; 10:114→116. #355 follow-up: move-параметры классов — callee теперь освобождает value-класс-параметры (`X_free(&p)` через буфер `_pendingParamCleanups`: emitFuncBody наполняет, visitBlock съедает после push фрейма тела — маршруты как у локалей, подавление `return p;`; критерий `_userClass` — синтетические shape не освобождаются; механика и готчи в §5): раньше параметр не освобождался вовсе (утечка heap-payload — live=1 после `take(a)`), затирание источника move-аргумента call-site расширено на параметры (`pass(a)→take(a)` — double-free исключён) и const+strict; E106-мина deferredAnon typeAnn без `_internal`; +3 кейса (04-ownership/{move-param-class-freed [R] live=0, warn-move-const-arg-strict}, 06-functions/move-param-forward), 4 expected.c регенерированы (move-to-fn, move-out-of-field, box-class-user, mx-sync-rethrow-wrap-call — дифф только перестановка `X_free` выше user-фн); 04:134→136, 06:139→140. #355 п.10: класс-элементы массивов — `arr[i] = it` (замена существующего) была поверхностной C-копией → double release (cleanup источника + поэлементный `X_free` массива); теперь retain-copy блок зеркально field-assign #354 (temp + retain заимствованного RHS + `X_free(&arr.data[i])` старого элемента + move темпа); КРИТИЧНО: ветка в assign.ts стоит ПОСЛЕ append-идиомы `a[a.length]=v` (~604, push-макрос растит length + регистрирует cleanup + сбрасывает arraySize) — первая попытка поставила ветку выше и сломала mx-container-array-of-errors (checked-get `tsc_array_get_checked_X` вместо fold-чтения `errs.data[0]`, потеря `tsc_array_free_X`-cleanup, запись в `.data[length]` мимо роста length); `arr.push(it)` класс-элемента — move честный в C: `it = (X){0};` через `_pushPostStmtCleanup` (раньше язык помечал E002, а C-копия оставалась = double release), const-источник → E003 / strict W008 + zero-out (зеркало call-args call-dispatch.ts:576); семантическое расхождение append-идиома (retain-copy) vs push-метод (move) — осознанное, в спеке; `Array<@heap-класс>` → интерим E416 `_rejectHeapClassArrayElem` (types/helpers.ts; вызовы new-expr.ts + expr/dispatch.ts ArrayLit): `resolveType(@heap X)` → `X *`, `cTypeToIdent('X *')` → `X__` — ident-раундтрип теряет указательность, struct/макросы/member-access расходятся → 6 ошибок gcc; фича = issue #361 (в т.ч. push-double-эиссия аргумента `_heap_0/_heap_1` и дыра `let a: X[] = []`+push без детекции); +4 кейса (08-collections/arrays: arr-index-assign-class [F], push-class-move-zero [F], err-push-const-class [E]; 07-classes/classes/err-array-of-heap-class [E]); `_moveZeroableC` экспортирован из vardecl.ts для method-dispatch. #355 п.9: move из поля объекта — `let b = o.inner` был поверхностным C-copy без затирания → double release payload (Outer_free + Inner_free(&b) одного payload); теперь memset слота поля + Member-borrow-check (const → E003 / strict W008, Ref-param → E004); strict W008 Ident-источника честно затирает C-слот (раньше предупреждение разрешало move, C-копия оставалась — double free); helper `_moveZeroableC` во всех 4 точках vardecl (tuple/скалярные алиасы → E003 даже в strict: C-const запись = UB); +2 кейса 07-classes (move-out-of-field [F] c memset-строкой, err-move-out-of-const-field [E]), warn-move-const-strict expected.c регенерирован (+`o = (Obj){0};`); спека 07-classes-ownership.md — подразделы «Move из const-источника» и «Move из поля объекта»; Array_-move shared-handle — issue #360. #355 п.8: циклические классы — @heap-деструктор string-release по значению handle (`n->name`, без `&` — раньше ВСЕ @heap-классы со string-полем давали invalid C «incompatible type»); value-цикл полей классов → error[E129] вместо тихого невалидного C (`opt_X` над незавершённым типом): прексан-DFS после Phase A по ctx.classes (value-рёбра — голый класс-тип и `X | null` opt_-обёртка; @heap/Ref/Arc/Weak/коллекции — указательные, циклы легальны; + embedded superClass; generic-инстансы вне охвата — mono-лейауты эмятся по требованию); @heap-деструктор НЕ каскадирует по указательным полям — alias-без-владения (узлы освобождаются владельцами-локалями), спека фиксирует; +1 кейс 14-stdlib/heap/desktop-heap-string-field [R], +2 кейса 07-classes/classes/err-value-cycle{,-mutual} [E]. #355 п.7: DU class-payload per-tag free-каскад — `_ensureClassFree` DU-ветка строит `classByTag` Map (классовое поле → теги по `tagVariantFields`), releases = String-строки + `${freeFn}(&self->f)` каскады, поле нескольких вариантов освобождается в каждом теге (активен один arm); раньше DU без String-полей вообще не эмитил `_free` → вызов undeclared = BAD-C. Попутно (П6) в assign.ts: `_expectedType = resolveDecimalBase(ctx, lt) ?? lt` — null для не-decimal затирал DU-контекст, тег литерала уходил `STR_LIT` в enum-слот; struct-ObjLit в присваивании оборачивается compound literal `(${lt}){...}` (как vardecl-инициализация). +2 кейса 03-types/discriminated-union (class-payload-free, class-field-du-cascade [R] live-strings before/after=0). #355 п.6: worker `spawn throws T` — throws-функция (механика в §6): `_throwsCtx`+`_usesGotoCleanup=false` на тело worker'а, вложенные throw/`?` штатным путём, пост-патч выходов в `env->result`/`return NULL`, happy-маркер ok=true, общий хвостовой return без дубля; контракт класса throw → E415 (sync+spawn; раньше sync-рана indexOf=-1 → `_Err_OtherErr` BAD-C); +4 кейса 09-errors/throw (nested-throw-spawn, propagate-spawn, nested-throw-spawn-happy [R]; nested-throw-spawn-errclass [E]), 3 expected.c регенерированы (mx-spawn-throw-* — формат exit-строки). #355 п.4: ранние выходы из async catch-арма флашат bind-слот — break/continue через `_emitLiveSlotFrees` перед goto (sync-ветки control-flow.ts async-стеков и async-ветки `_emitAsyncStmt` — обе семьи путей), continue вошёл в `catchEndsControl` (arm-end free не эмитится мёртвым); switch в async-контексте маршрутизируется через `_emitAsyncRegStmt`(теперь с actx)`→_emitAsyncSwitch` if/else-форму: break-в-кейсе завершает кейс (sync C-switch + async-подмена метки ломали цикл), continue-в-кейсе — `_asyncContinueStack`-goto с flush (lookup в `actx.loopLabels` был мёртвым полем — continue глотался молча), labeled — goto+flush; +3 кейса 10-async/promise (catch-{break,continue,switch-continue}-flush), 1 expected.c регенерирован (async-while/while-try-catch — добавился flush в catch-арме). #355 п.3: await внутри finally — все 3 позы эмиссии finally (finally-only try, err-копия+happy-копия no-catch try, after-копия try с catch) маршрутизируются через `ctx._emitAsyncStmt` (await в finally = слот+poll+контракт; раньше finally шёл в sync `visitStmt` → bare `*_awaitable(...)`-ctor без слота/опроса/ok-check — пауза молча не происходила, throws-ошибка терялась, vardecl-await дропался); scan.ts `_collectAwaitStates` обходит finally (await-поля SM struct объявляются); двойная эмиссия no-catch finally шарит await-слоты через awaitIdx/awaitMeta-rollback после err-копии (case-номера НЕ откатываются — метки уникальны); propagation в `self->_result` ДО finally — локальный `_try_err_K` throw-only try это C-локалка case'а и не переживает remount poll-функции через await в finally (bind-слоты — единый порядок; JS last-write-wins: throw из finally перезапишет); implicit done throws-фн пишет `self->_result = {.ok=true}` в `_buildAsyncPoll` (найден попутно по П6: zero-union читался ok=false → каждый caller дивертил в catch с пустым payload); throws-await в finally non-throws фн — E415 (autoprop-вне-try); +6 кейсов 10-async/promise (finally-await-{basic,caught,vardecl,propagate,propagate-happy} [R] + err-finally-await-nothrows [E]), 4 expected.c регенерированы (throw-try-finally-propagate + 09-errors mx-async-{autoprop-payload,finally-no-catch,throw-new-from-catch}). #355 п.5: синхронный throw внутри async try — divert в catch (маркер `__TSC_ASYNC_THROW_K_N__` патчится в слот try; throw-only try — локальный `Result_void_<Cls> _try_err_K`), вложенные throw (if/while) тем же маршрутом через control-flow-делегат, throw вне try — autoprop в `self->_result` (non-throws → E415), dead-catch — catch не эмитится, если try не может упасть; `throw new X`/`catch (e: X)` регистрируют X как throws-класс ТОЛЬКО в async-контексте (sync-классы с конструктором не тронуты — регресс 07-classes super-msg/extra-fields пойман полным регрессом и закрыт); +8 кейсов 10-async/promise (6 [R] + 2 [E]).#355 п.2: throws-class contract — 7 поз десинхрона throws-классов закрыты E415 вместо тихого бага: sync `?`/bare-call покрытие (`_wrapErrForCaller`: непокрытый класс → E415; union-callee → только идентичный union caller'а — 13-build/safe-math union→identical остался зелёным), sync catch-тип против throws вызова + Error→TscError нормализация (`_emitCatchBodies`; `catch (e: Error)` раньше эмитил невалидный C), multi-catch arm-индекс = позиция класса в union (перевёрнутый порядок catch давал invalid C), async autoprop throws-контракт (non-throws caller больше не глотает ошибку bare-exit'ом), async catch-param нормализация+валидация, async try-no-catch throwsKey-сверка, async union throws → E415 (раньше `Result_T_undefined`); попутно: лишние аргументы throws-конструктора → E415 вместо тихой потери (Throw-эмиссия + new-expr); +8 кейсов 09-errors (+ propagate/err-union-propagate-reorder, err-union-into-single, err-throw-new-extra-args; try-catch/err-catch-param-mismatch, catch-error-used, err-multi-catch-order, err-multi-catch-unknown-class; propagate/err-throws-mismatch), +6 кейсов 10-async (promise/catch-error-used + err-* ×5); старые expected.c не мигрировали. #355 п.1: унифицированная divert-нормализация — реестр `_asyncDivertSites` + патч не-bind throws-сайтов в struct move в bind-слот (ранний упавший throws-await больше не биндит garbage из zero-filled слота), Promise.all-нормализация слита с try-уровневой (C байт-в-байт прежний), гетерогенные Result-типы в одном try → E415; +4 кейса 10-async (promise/multi-await-{first,second}-fails [R], promise/multi-await-hetero [E], promise-all/group-then-await-fails [R]); старые expected.c не мигрировали. #354 scope-exit: честный async catch — divert'ы до чтения `.value` + bind-слот «последний throws-await» + arm-end free + resume после try, Promise.all per-item divert + нормализация слота struct-move'ом (E415 гетерогенные), try-без-catch → finally → `self->_result` copy + E415, autoprop вне try, spawn throws env/join free, `_walkSpawnThrows`; sync-фаза: `_resultSlotStack` live-flush на ранних выходах catch-армов; ownership-каскад: `tsc_array_free_X` цикл `X_free`, `tsc_array_push_X` retain, `_ensureClassFree` каскад по classFields (`_classFreeEmitted` ДО скана — циклы разрываются), ownership-aware class-field assign, throw-Ident move, closure-String heap-init; ~15 expected.c осознанно регенерированы; +1 кейс 10-async/promise-all/one-error. Предыдущее: 2229/8 (2026-12-02; прирост с базы 2188 = +41: #346 generic type aliases +10 (03-types/generic-alias: nullable-basic, transparent-scalar, struct-pair, wrapper-ref, nullable-ref, err-arc-primitive, recursive-tree, tuple-alias, err-arity, err-no-args — механика в §25), промежуточные #330/#331-эпика +17 (каналы static ×6, io pipe/read-line ×3, keys ×4, char-структуры ×1 — разбивка в их коммитах), #344 bool literal +4, #343 numeric literal +14. #343 (numeric literal types): `type N = 1 | 2` → `typedef <carrier> N` (НЕ enum — значения настоящие числа носителя, арифметика следует носителю), дефолт носителя = `number`→defaultNumber профиля, явный `type N: u8 = …` через underlying-аннотацию (`TypeAlias.underlying` в AST + парсер между typeParams и `=`); носители NUMERIC_CARRIERS (number, i8..u64, f32/f64, d8..d64, usize/isize); механика = scalar alias (classes: `isScalarAlias`+`innerType`+`isNumericLiteralUnion`+`members`, ctype переменной = имя алиаса); проверки: E101 fit/дробный-в-целом (reuse `_checkLiteralFitsType`), E114 member-set в vardecl/assign (члены сравниваются числово), E109 — mixed (bool-смешение кидает boolean-сообщение — приоритет паритетен resolveType), inline `const x: 1|2`, нечисловой носитель, non-nullable runtime union `type U = i32|f64` (раньше тихий `void *`); попутно починена печать scalar alias: console.ts разворачивает `isScalarAlias`→`innerType` (`type UserId = i32; console.log(id)` больше не E416); +14 кейсов 03-types/numeric-literal (03-types: 568→582). #344 (bool literal): `type Bool = true|false` коллапсирует в `bool`, `+null` → `opt_bool`; строгое подмножество (`type T = true`) — E109; +4 кейса 03-types/bool-literal. Предыдущее: 2188/8 (2026-12-01; прирост с базы 2185 = #329: +3 кейса — 16-tooling/nes/read-joy [F profile:nes], 16-tooling/nes/console-noop [F profile:nes, host-gcc smoke TSC_EMBEDDED-веток], 16-tooling/nes/err-std-nes-desktop [E E300]; 7 expected.c отрегенерированы — только строка 1: `#include "runtime.h"` → платформенный хедер (nes/{blink,usize-u16,profile/warn-i64-expensive}, capabilities/hex-literal-no-fpu, 13-build/alignment/warn-padding, platform/{genesis,spectrum}); все 16 секций + book green; skips окруженческие: 10-async 1×, 13-build 4×, 14-stdlib 3× (ndk-clang + 2 string no-expected). Предыдущее: 2185/8 (#328 — см. §21). СЧЁТЧИК ФАЗЫ 4 «2205/9» задваивал io(14)/avr(12) — они уже внутри полного 14-stdlib (315+26=341 в записи «14(341)»); каноническая база #327 = 2179/8; #327 честный прирост +6: io/{accept-reader,bind-process-stdout,read-line,pipe,write-sync} [R] + avr/io-stdout-uart [R] simavr). Предыдущее: 2175 / 8 skipped (2026-12-01, #326; all 16 sections + book green). #233 (unknown/misplaced decorator): парсер — декоратор перед не-объявлением = SyntaxError «must precede a declaration» (раньше молча глотался в dummy-ExprStmt); прескап program.ts после `_decoratorFns` — unknown decorator (не builtin из {static,readonly,platform,struct,pool,heap,packed,align,isr,stack}, не decorator function; dotted `@a.b` всегда unknown) → W015, strict `no-unknown-decorator` → E420; ГОТЧА: прескап бросает ВНЕ Phase B — без bag-обёртки (образец E307) рендер теряет `error[E420]:`-заголовок и E-кейс падает. #319 (bool-паттерны match, TC39-паритет): `true`/`false` литералы в паттернах — `MatchLit.litType` сужен до `'number'|'string'|'bool'` (фантом `'boolean'` убран), парсер `TK.BOOL`-ветка, условие кодгена `disc`/`!disc`; исчерпываемость bool — третий закрытый домен (enum, bool, null+non-null): покрытие `{true,false}` без `_` → последний arm эмитится как `else`, непокрытие → E110 (сообщение генерализовано «on enum»→«on», пинов тестами не было); интерьеры `|`-веток (MatchOr) в покрытии не считаются — как у enum; +4 кейса 05-control-flow/match/{bool-literals,bool-false-wildcard,bool-exhaustive,err-bool-partial} (05: 57→61). #320 (W014 — см. §16): +3 кейса 09-errors/throws/{result-value-no-ok,result-value-fn-no-ok} с expected.warning + {result-value-ok-indirect} с expected.no-warning (09: 56→59). #322 (decimal overflow — шаг 2 add-плана, ADD-F006): decimal `+`/`-`/`+=`/`-=` теперь эмітят defined two's-complement wrap через unsigned cast `(d32_t)((uint32_t)a + (uint32_t)b)` (голый signed `a + b` — UB для d32/d64), `scaleLiteral` переписан на точную конверсию строка→BigInt (double-промежуточность теряла d64 MAX-литерал `92233720368.54775807` → ложный E101 2⁶³); +2 кейса 03-types/decimal/{overflow-wrap,overflow-wrap-compound} ([R], значения −1.28/−327.68/−214748.3648/−92233720368.54775808 и compound −214748.3648/−1.28), 11 expected.c осознанно мигрированы на wrap-эмиссию; прогнаны decimal-фаза 128✓ + no-lossy-cast 9✓ + literals/decimal 1✓ + err-ref-local-d32 1✓ — полный phased rerun НЕ выполнялся; факт: safe-math decimal не проверяет (как float), `*` сужается wrap'ом (d8 1.2*1.2 → −1.12); спека 03-decimal-types.md §Overflow + 03-numbers.md. Предыдущее: 2143 green / 8 skipped (2026-11-18, #307 escape-последовательности — см. §20; all 16 sections + book green; skips окруженческие: 10-async android-main ndk-clang, 13-build 4×, 14-stdlib 3×). #307: лексер декодирует JS-эскейпы в строках/char/template по JS-семантике (`\uXXXX`, `\u{...}`, `\xNN`, суррогатные пары, line continuation, unknown → drop backslash, окталы/лone-суррогаты = ошибки), кодоген повторно кодирует в C через общий `escapeCString` (9 эмиссий), native-блоки получают raw-текст; +20 кейсов 08-collections/strings/{escape-*,err-escape-*}; 3 старых regex-входа исправлены на TS-корректный двойной бэкслеш (`"(\\w+)"`, зависели от старого C-прохода одиночного `\w`). Предыдущее: 2123 green / 8 skipped (2026-11-16, #298 s0–s6, s7 — только документация; эпик «TS-семантика замыканий, глобальная ячейка»: s0–s3 верхний уровень = прямая ссылка через promotion в static global + var/per-iteration циклы (b21d3e69, closes #302), s6 запрет Ref/Mut на самостоятельных примитивах = error[E128] (см. §19; +10 кейсов 04-ownership/ownership, 2 expected.error перевернуты: 06-functions/closures/err-escaping-{mut,ref} E020→E128), s4 env-иерархия в телах замыканий (см. §19), s5 спец-итерируемые for-of = per-iteration cells + П6-фикши String-retain/url.h-ARC (см. §19; +5 кейсов: 3× 05-control-flow/for-of/{set,map-entries,string-codepoints}-arrow-per-iteration, 14-stdlib/url/urlparams-arrow-per-iteration, 06-functions/closures/param-string-cell-heap-arg; 1 expected.c перегенерирован — closure-assign-type, добавилась строка `tsc_string_retain(env->x)` после String-copy-in); s4: +9 кейсов 06-functions/closures, 148 expected.c осознанно перегенерированы — C-`const` снят с коллекций, array-макросы перенесены в fwd; предыдущее: #295 ordering & closures v2 — all 16 sections + book green; v2a hoisting: pre-scan деклараций + ленивый C-эмисс (ec2e99f7); v2b вложенные именованные `function` — shared-cell env, hoisted binding'и, рекурсия/мутуальная через forward-прототипы, +13 кейсов 06-functions/nested-fn (1691ae37); v2c-1 стрелки → shared cells (f30f803c): preScan сканирует subtree на захватывающие arrow (без explicit capture list), same-block локали + параметры enclosing-функции cellable-типов (`_CELLABLE` = примитивы + String) становятся ячейками block env, env стрелки получает единственную `_outer`-ссылку (`env->_outer->x` в dispatch через `_outerCell`-маркер), `tsc_env_retain` при создании + release в destroy fn; W013 удалён (см. §16); попутные фиксы: cleanup-изоляция тел closure/lambda (Return больше не крадёт release block env — латентный use-after-free v2b), двойной вызов call-result closure callee → `tsc_closure _clo_N` temp + post-stmt release, block env аллоцируется через `ctx._envAlloc()` (static pool на AVR — П1, env-pool-avr зелёный на simavr); +3 кейса shared-cell-arrow*, регенерировано 19 expected.c (13 closures + 5 arrays + env-pool-avr), удалено 6 expected.warning; v2c-2 per-iteration loop cells (5cf94443): `for (let i...)`/`for-of` с захватом body-стрелками — свежий env на итерацию (copy-in на входе, copy-out на cleanup-пути для C-style for — LIFO до release, покрывает break/continue), escaping-замыкания удерживают свою итерацию; `var`-loop и спец-итерируемые for-of — snapshot (граница); +4 кейса shared-cell-for*, флипов expected.c ноль; snapshot-границы v2c (документированы в 06-closures D2/D3): верхний уровень программы, внешний блок, тело замыкания, без аннотации/литерала; предыдущее: full phased rerun 2026-11-16, #294 W013 snapshot-capture warning — all 16 sections + book green; +9 кейсов 06-functions/closures/warn-* (5 warn [R]+W013 из них `warn-static-promoted-snapshot` фиксирует снапшот продвинутого в static global примитива, 4 no-warning чистые — factory/box/shadow/read-before), +`expected.warning` на 06-functions/closures/callback-param-env (истинное срабатывание), +`expected.no-warning` на 14-stdlib/reactive/batched (reactive-колбэк шарит глобал — первое реальное использование no-warning с #177); скан func-ref-vars извлечён из program.ts в общий модуль `compiler/func-ref-vars.ts` (+ `collectReactiveArrows`) — C-вывод байт-в-байт прежний; предыдущее: full phased rerun 2026-11-16, #290 ф2 ARC env + ф3 static env pool — all 16 sections + book green; ф2: env замыканий = ARC-значение: каждый env struct начинается с `tsc_env_hdr {int _refcount; void (*_destroy)(void*)}`, создание rc=1, копия из Ident → `tsc_env_retain`, результат фабричного Call → move (без retain), reassign → сохранить старый env → записать новый (+retain if Ident) → mirror `x_env = x.env` → `tsc_env_release(old)`, scope-exit → `tsc_env_release`, return owned-Ident → move (cleanup подавлен), return param/borrowed → retain, параметры-замыкания = строгий borrow; destroy fn больше НЕ делает `free(env)` — dealloc в `tsc_env_release`; +6 кейсов 06-functions/closures/arc-* (06: 72→78), регенерирован 51 expected.c (49 в 08-collections + 1 в 04-ownership + 1 артефактного фильтра: hdr в envInit/typedef, destroy без free, `tsc_env_release` в cleanup); ПОЧИНЕНО попутно: (а) Set.forEach передавал сырую `_lambda_N` (новая `_env`-сигнатура) в C-макрос — теперь оборачивается в `envFnToPlainAdapter` как у массивов; (б) return owned-Ident эмитил cleanup ПОСЛЕ `return` (dead code → утечка String/env) — `_emitFuncCleanup` перенесён до return; ф3: static env pool под `#ifdef TSC_EMBEDDED` — first-fit free-list со сплитом+коалесценгом (НЕ ring buffer), `tsc_env_alloc/dealloc` на allocator:"static" (эмиссия через `ctx._envAlloc()` на всех 8 env-сайтах), кодген эмитит `#ifndef TSC_ENV_POOL_SIZE / #define <2×суммы env-оценок, min 64> / #endif` перед include (оценка копится в `ctx._envPoolBytes` в hoistClosure), `-D`-оврайд побеждает, исчерпание = `panic[E403] env pool exhausted: need N, M in use, pool K` + abort; +1 кейс 04-ownership/closures/env-pool-avr (avr-gcc+simavr: цикл create/retain/release, пул 24 байта проверен пробой); заголовок корпуса пересчитан: фаза 1 оставила 1986 при фактических 08=237; остаточные keep-alive утечки (by design): staged env `_tsc_cb_env_N` (promise.then/catch/finally, таймеры), arg-position замыкания, отброшенные фабричные вызовы; спека 06-closures §6.1/§6.2 переписана; стек-фаст-пат (issue #290 план п.6, замыкание без копий/escape → env на стеке) — не реализован, оптимизация с той же семантикой. Предыдущее: full phased rerun 2026-11-15, #290 ф1 — all 16 sections + book green; #290 ф1 перевёл замыкания на env-forwarding конвенцию вызова (см. готчу в §9), добавил 5 кейсов 06-functions/closures/{callback-param-env,callback-plain-fn-param,object-literal-capture,closure-copy,closure-array-call} (06: 67→72) и регенерировал 22 expected.c (лямбды теперь `void *_env`-сигнатура, plain-fn → `_fn_adapter`, вызовы всегда с `.env`); предыдущие счётчики секций в таблице ниже обновлены до фактических; full phased rerun 2026-11-08, #257 — all 16 sections green; #257 добавил 5 кейсов: 07-classes/classes/{field-defaults,new-member-access}, 08-collections/maps/string-number, 04-ownership/arc/arc-field-defaults, 06-functions/functions/mut-param-reject, починил забытый после #238 кейс 14-stdlib/reactive-optimize/build-os (input.sh звал удалённую `build-cmake` → `build --emit cmake`) и регенерировал 10 expected.c — field-defaults теперь честно эмитятся; #252 добавил 5 init-кейсов, #254 — 6 pm-кейсов: remove/basic, remove/not-installed, install/aliases-i-u-r, install/adds-to-manifest, update/resolve-range, update/bare-no-wipe; #255 — build/alias-b; #256 — 13-build/format → 13-build/lint/{format-noop,format-idempotent}, счёт без изменений. Full phased rerun 2026-11-03 (unicode idents #230 + bigint mixing #231, dist build clean): all 16 sections + book green. 2026-11-04 (#236): `@struct` allowed on ALL platforms — E304 non-embedded branch removed from class.ts; methods-ban (E412) and `_isInline` marking no longer gated on `isEmbedded`; desktop C-output is byte-identical to avr for data-only classes; runner resolves `@tsclang/compiler` from dist — `pnpm build` BEFORE rerunning tests after compiler changes. Manual gcc from Git Bash fails SILENTLY (exit 1, zero diagnostics — cc1.exe needs the MSYS2 runtime); for ad-hoc compile checks use `/c/msys64/usr/bin/bash -lc "gcc input.c -o app.exe -I.../runtime && ./app.exe"` — the same way the runner does it (tests/src/compilers/msys2.ts). Phased rerun after #236: 14-stdlib 303✓, 07-classes 45✓; 13-build 188✓ на 2026-11-07 (#251 вернул run — 3 кейса 176✓, #252 init-пресеты +5 → 181✓, #254 pm +6 → 187✓, #255 alias-b +1; до #251 — 170✓); 201✓/2s на 2026-11-12 (#282 ф5: компилирующие corpus-emit — только через пин `builds.<n>.toolchain` (emit-binary, flash-avrdude-mock), cmake-expected += `set(CMAKE_C_COMPILER <имя>)` — пишется всегда); 204✓/2s на 2026-11-14 (#283: +platform/build-android, +platform/run-ios (needs-tools xcrun), err-emit-flash-no-avrdude переписан на детерминированный PATH-scrub — см. готчу в §17). 2026-11-14 (#237): 02-syntax/comparison +4 error-кейса err-eq-* (E125) → 139✓; follow-up тем же днём: +err-eq-number-bool — number↔boolean тоже E125 (user decision: any category mix rejected) → 140✓; 2026-11-15 (redesign #237 + array half #284): mixed `==` coerces JS-style + W012 — 4 старых err-eq-* перевернуты в позитивные, итого comparison: 7 eq-coerce-* [R]+W012, 3 strict-E125 (no-mixed-eq), 3 array-eq-{int,string,float} [R] (content equality, IEEE поэлементно), 5 err-eq-* E126 (scalar↔complex, nested, class-elem, разные T/U) → 28✓, секция 02-syntax 154✓; 2026-11-15 (null half #284): +5 err-null-* E127 (value-тип == null) +2 замка [R] (null-eq-null, weak-null-check — указатели null-check легален) → comparison 35✓, секция 02-syntax 161✓; известные окруженческие провалы на этой машине: 14-stdlib/reactive-optimize/build-os и 16-tooling/wasm/err-no-emcc (emsdk в Windows PATH — тест ждёт отсутствия emcc). Bigint mixing rules (#231): any expression containing an n-literal infers 64-bit (`let a = 42n + 1` → int64_t even under defaultNumber=f64 — vardecl uses `_effectiveType` when `hasBigintLiteral(init)`); E124 target `number` resolves through defaultNumber BEFORE the bigint check (i64 default accepts `let a: number = 42n`, f64 → E124; `42n + 1` into f64-number → E100); n-literals always emit C suffix by value range in ANY expression position (`42LL`, `18446744073709551615ULL` — bare out-of-i64-range decimal is a C constraint violation; `literalToC` + `binaryWidened` both suffix). Known edge, separate issue: unary minus on `-9223372036854775808n` (i64 min) is inconsistent — annotated i64 OK (vardecl split-form special case), unannotated → false E101, in binary expr → silently uint64. All three former baseline failures are resolved: `03-types/widening/warn-not-array` fixed in dd2a8348 (#226), `10-async/async-fn/warn-async-recursion` replaced by `err-async-recursion` E307 in 5b0d9a86 (#228), `06-functions/function-values/store-in-var` turned green after the #227 closure-inferCall fix (3970fde3). `12-modules` warn-native-block/warn-unsafe-block were broken test data since #179 — fixed in #208 commit.

**Engine self-tests (`packages/test-engine/test/`, `pnpm test:engine:lib`):** 301p/0f/5xf/2xp/1skip (309; 2026-11-30 — #312: dry-run manifest H4/M8 (caseId/executionKey identity, потоковый JSONL, CLI `--manifest`), operand-дескрипторы границ H9/H11, независимый completeness-чекер H10 + mutation-самотесты, carrier 10⁵ DoD (1 skip = opt-in 10⁶ через `TSC_CARRIER_MILLION=1`); #321 (2026-11-30): rename дескрипторов — единое семейство MIN/MIN_BELOW/MAX_ABOVE для всех типов, float `min` = −FLT_MAX (Rust-схема), счёт 309 без изменений; ранее #311: единый error-контракт run/build/compile — `TscCompilationError` только для `isTscErrorBag`-диагностик (`[E...]`-формат), не-диагностики (краш, ENOENT) пробрасываются как есть, +6 тестов error-identity; ранее #309: settings-слой H3/M12/B1, build() H1, forbidOnly H5, фильтры/CLI/matrix/run-path самотесты). The 2 xpass are intentional self-tests of the xpass path. Engine is THE primary testing mechanism (#206): collect-then-run (async), hooks with poison propagation, xfail markers, three-phase errors (TscCompilationError/CompileError/RuntimeError), 30s compile timeouts, target-honest backend selection (B1: `backendForTarget` — один лукап для гейта контрактов И исполнения; `backendAvailable` — кэш одного probe на имя бекенда за процесс, throwing probe = недоступен).

**CLI-раннер + settings-слой (#309, CONTRACT §6.1/§3.10):** `test-engine/src/cli.ts` — единственная дверь запуска: `pnpm test:engine [путь] [-t sub…] [--json[=path]]` (без пути — весь cases-engine, пока пуст → guard-ошибка). Discovery — рекурсивный `*.test.ts` (skips: node_modules/__c-snapshots__/fixtures/.git); исполнение — `runSuite` с cache-busted динамическими импортами (`?run=N` — фиксстуры ре-исполняются повторными main() в самотестах; без query импорты движка из фиксстур попадают в тот же module instance). Guard'ы пустых зелёных = exit 1: несуществующий путь, пустой discovery, любое значение `-t` без совпадений (throw из execute — per-value: опечатанное значение названо по имени), импортированные модули без регистраций; прямой запуск .test.ts мимо раннера ловит process-exit хук движка (armExitHook). `-t` — один флаг, значения через пробел, OR-семантика (форма `-t=v` и второй `-t` — usage-ошибки; путь — до `-t`: после него каждое голое слово — фильтр). `src/settings.ts` — `sets`/`settings`/`contract`: зоны names/settings/dictionaries (валидация по словарям @tsclang/shared), канонический ID точки `a=x | strict=[safe-math], target=desktop, defaultNumber=i32` (ключ C-снапшота), etalon вызывается ровно один раз на регистрации. Эталон трёх видов (#309 H1): `{kind:"run", stdout}` / `{kind:"compile"}` (сборка тулчейном таргета без запуска — через `build()`) / `{kind:"error", fragment}`; обе формы декларации легитимны — отдельные contract() или ветвление etalon по `p.settings.target`. `settings()` БЕЗ `defaultNumber` = ошибка (H3: неявный i32 молча подменял профиль — desktop→f64, avr→i16); M12: правила strict сортируются внутри набора, дубли (набор/значение оси) = ошибка «would register twice». Гейт run- и compile-kind — один и тот же `backendForTarget` + `backendAvailable` (B1); недоступный таргет = видимый test.skip, error-kind без гейта. `test.only` в дереве раннера = run error exit 1 (H5: forbidOnly в ExecuteOpts, CLI передаёт true; программный runSuite сохраняет .only). `src/operand-matrix.ts` — `operandMatrix`: per-type `{id, source, repr}` для генератор-сьютов, границы вербатим из matrix.ts (repr без n-суффикса), SMALL = matrix.valid[1][0], IEEE-спецы для f32/f64, char = числовые литералы + 'A'/'Z'; канонические дескрипторы границ (#321 rename, CONTRACT §3.3 v1.9): единое семейство MIN/MIN_BELOW/MAX_ABOVE для всех типов; целые/decimal — стороны ровно из matrix.outOfRange (односторонние типы — односторонние дескрипторы), float MIN/MIN_POSITIVE/MAX (shortest round-trip; `min` у float = −FLT_MAX, схема Rust f32::MIN — ловушки C FLT_MIN нет) + NaN/±Infinity/−0, за границами — только конечные double-литералы-дескрипторы, НЕ арифметика ±1 (IEEE-поглощение: MAX+1 === MAX): f32 — MIN_BELOW/MAX_ABOVE/SUBNORMAL, f64 — только SUBNORMAL (конечного дабла за DBL_MAX нет), char MAX/MIN_BELOW/MAX_ABOVE = 255/−1/256. Константы осей в matrix.ts (ALL_NUMBER_TYPES 18 / DEFAULT_NUMBER_TYPES / DEFAULT_TARGETS / STRICT_ALL) + реэкспорт из engine и субпуть exports `./matrix`. Легаси `printSummary`/`resolveCliArgs` удалены; 7 рукописных run.ts удалены (spec-сьюты и ci.yml — на раннере, book-шарды = мульти-`-t`). Dry-run manifest (`--manifest`/`generateManifest`), независимая полнота (`checkManifest`), operand-дескрипторы и carrier 10⁵ — #312 (CONTRACT §6.2/§3.3), архитектура — в §12.

**Spec audit (#205):** spec files carry `> Spec status:` markers (verified @ commit / unverified). 01-intro verified @ 4ad8489d. Chapter files + tests are the source of truth; #205 is the decision log. Rules: move keeps status; split → recheck seams.

**Spec-suites (`packages/tests/test/spec/`, run via CLI-раннер `pnpm test:engine <путь>`):**

| Suite | Result | xfail (issue) |
|-------|--------|---------------|
| 02-syntax/02-variables | 280p/0f/3xf (283) | 3 literal-case files are **matrix-driven** (#223): range/invalid/alt-literals iterate `test-engine/src/matrix.ts` (anchors 8.x per type, 9.x by radix, 10.x per type); #215 Arc/Weak zero-value ×2, #216 enum `?` sugar ×1 |
| 02-syntax/02-formatting | 52p/0f/8xf (60) | #209 untyped arrow param ×2, #210 forEach macro, #211 tagged template, #212 ++/-- ASI ×2, #213 anon-struct Array typedef, #214 tsc_dtoa digits |
| 03-types/cast-pairs | 201p/0f (201) | 14×14 numeric `as`-cast pairs (desktop gcc, self-casts included) + 5 avr samples gated on avr-gcc availability; expectations probed, zero cast bugs found |
| 04-ownership | 6p/0f (6) | 04-primitives (#310): E128 deny-set Ref/Mut на самостоятельных примитивах (параметр/локальная-Ident/явный захват — D5 синтаксис требует `()` после capture list) + позитив-границы: Mut<Box> мутация, `Ref<i32> = arr[0]` (аннотация резолвится свободно, 04-primitives.md:48-52). Перенесён из book-сьюта (#310): 00.1.4 не содержит Ref/Mut-кода — book-тест тестирует только код из книги |
| 13-build/cli | 171p/0f/2s (173) | CLI surface suite (#238): dictionary-driven from `dictionary.json` = what book 00.2.2/00.2.4/00.7 CLAIMS (book is the priority source, every entry carries provenance; 00.2.4 = quick start — до 2026-11-09 была 00.2.3, теперь 00.2.3 = dev-install, option tables live in 00.7.2+). Spawns `packages/cli/dist/index.js` (`pnpm build` first); gcc-dependent probes (--emit binary) use `runCli({viaMsys2:true})` — MSYS2 login-bash wrap, plain win32 spawn has broken gcc (#241 closed 2026-11-07: missing gcc/avr-objcopy/avrdude → pre-check `ConfigError: ... requires X in PATH`; found-but-silent gcc prints an MSYS2 hint after `gcc failed:`; avrdude args built by pure `buildAvrdudeArgs` in `cli/flash.ts` and unit-tested; hardware-free flash E2E = corpus `13-build/build/flash-avrdude-mock` — real avr-gcc/avr-objcopy + shim avrdude recording exact argv, `needs-unix` marker → runs inside WSL on win32 (2026-11-07; 13-build 173✓)). 2 skips = emcc/avr-gcc absent. 2026-11-06 surface fixes (#242–#244, #247): bare `tsclang` → help + exit 0; `<cmd> --help` universal (per-command where defined, main help otherwise); unknown options hard-error via `COMMAND_FLAGS` registry in `cli/args.ts` (single source for both checks; inline `--x=y` rejected with a hint, only `lint --rule=` allowed); `--no-cache` is build-only, not in the global help. 2026-11-06 (#238): `-w` alias dropped — `--watch` единственное написание; `build-cmake` заменена на `build --emit cmake` (генерирует CMakeLists.txt в outDir через `generateProjectCmake`, без компиляции .c; главы книги 00.7.7-17 перенумерованы в 00.7.6-16, `generateBuildCmake` остался для сайд-эффекта emit=c); `--outDir` переименован в `--out-dir` без алиаса; `--command` post-build hook (CLI flag перекрывает `builds.<name>.command` из КОРНЕВОГО манифеста; env `TSC_OUT_DIR`; one-shot пробрасывает exit-код команды, `--watch` убивает дерево прошлой команды — taskkill /T на win, SIGTERM группе на unix — и перезапускает после успешной пересборки; shell ХОСТА: на win это cmd.exe, который НЕ понимает `./` и прямые слеши — бинарь запускать как `out\hello`, на unix `./out/hello`; gcc-тест с бинарём платформозависим). Corpus: 3 забытых build-cmake кейса (avr/desktop/profile-select) мигрированы на `--emit cmake` (2cec7a49). 2026-11-06 (#238, финал): команда `run` удалена — полностью заменена `--command` (argv программы теперь внутри строки команды, `--`-обрезка args.ts вычищена); `runDebugCommand` переехала в `cli/commands/debug.ts`; validate-config больше не отвергает library-манифесты (рудимент run); глава книги 00.7.3-run.md удалена, 00.7.4-16 → 00.7.3-15 («14 команд»); corpus 13-build/run/ удалён (170✓). 2026-11-07 (#251): `run` ВОЗВРАЩЕНА — но с npm-семантикой (имя было свободно): именованные задачи из top-level `scripts` КОРНЕВОГО манифеста (объект непустых строк; validate-config типизирует: не-объект/не-строка → ConfigError); `tsclang run` без аргумента — список скриптов exit 0, `run <name>` — shell хоста + stdio inherit + проброс exit-кода скрипта, unknown → `ConfigError: unknown script 'x'; available: ...`; **self-shim**: mkdtemp-каталог с обёрткой `tsclang` (win `.cmd` / unix sh + chmod 755) prepended к PATH → `tsclang` внутри скриптов всегда вызывает ЭТОТ CLI без глобальной установки (аналог node_modules/.bin; в tsx-режиме shim ломается — argv[1]=src/index.ts без лоадера, тесты требуют dist); архитектурный принцип: события сборки (watch, kill-tree, respawn артефакта) обслуживает build флагами `--watch`/`--emit exec`/`--command`, scripts — только слой именования поверх (`run dev` = `build --watch --emit exec` работает полностью); книга: 00.7.3-run.md возвращена, 00.7.3-15 → 00.7.4-16 (15 команд), TOC/00.7.1/dictionary provenance синхронизированы; corpus 13-build/run/ возвращён: run-basic/run-exit-code/run-unknown (13-build 176✓). Remaining CLI bugs: #245, #246, #253 investigation (#239/#240 закрыты db425a4f, #241 — 2026-11-07, #252 — 2026-11-07). Emit-ось = лестница пайплайна (2026-11-07, #238 К4): desktop `c → binary → exec`, embedded `c → hex → flash`, wasm — свой конец, `cmake` — выход со ступени C; симметрия exec:binary = flash:hex (артефакт остаётся + действие последней мили). `--emit exec` = binary-ступень (gcc, pre-check как у К3) + запуск артефакта прямым spawn по абсолютному пути БЕЗ shell (cmd.exe `./` vs `\` грабли не возникают; win: подбирается `<stem>.exe`, т.к. MinGW gcc дописывает .exe); one-shot пробрасывает exit-код программы (spawnSync+process.exit), `--watch` переиспользует kill-tree машинерию `--command` (в `_runCommand` exec-ветка стоит ПЕРЕД `if (!_command)`); `exec` + эффективный `--command` → ConfigError (exec сам запускатель; аргументы/env программы → `binary --command`); манифест `builds.dev={emit:"exec"}` работает — нового ключа не нужно. 2026-11-07 (#252) init-пресеты + emit dts + обязательный type: позиционное имя init через `firstPositional` + `VALUE_FLAGS.init = {'--type'}` (голый цикл ел значения флагов: `init --type library mylib` создавал папку `library`); `packageGenerate(name, type, preset)` — default executable = builds.desktop {emit binary, outDir build/desktop, O2} + scripts {start,dev} + src/main.tsc + test/main.test.tsc; `--avr` = builds.avr (profile avr, mcu atmega328p, emit flash, outDir build/avr, Os, flash {programmer arduino, port /dev/ttyUSB0, baud 115200}) + scripts {flash}; `--library` = index.tsc (`export function hello`) + builds.dts {main index.tsc, emit dts, outDir build/dts} + scripts {dts}; `--declaration` = index.d.tsc (`declare function example_add` / `declare const EXAMPLE_OK`); `type` ОБЯЗАТЕЛЕН в validate-config: `executable|library|declaration|platform|package` ('package' — новый родовый в PACKAGE_TYPE_VALUES; радиус: validateConfig зовёт только validate-config, 4 semver-фикстуры корпуса получили `"type": "package"`); `emit dts` — выход из лестницы без codegen (реюз emitDtsSync из emit-dts команды, outDir, `Emitted <path> (N declarations)`); EMIT_VALUES в shared — одной правкой закрывает валидацию, help и ConfigError-список; `builds.<n>.main` реализован (спека документировала, код не умел; VALID_BUILD_KEYS + main): цепочка позиционный .tsc > builds.<n>.main > pkg.main, missingInput отложен до резолва buildCfg (у library нет top-level main, вход приходит из builds); self-shim run: абсолютный `process.execPath` вместо голого `node` (spawned cmd.exe в corpus-песочнице не резолвит node из PATH — лома́л corpus-кейс type-library-dts); dictionary init: --avr + --type values +package + creates test/main.test.tsc; corpus 13-build +5 init-кейсов (181✓). 2026-11-07 (#254) pm-команды: словарь получил alias-поля install/update + NEW remove; `<cmd> --help` для всех 5 pm-команд (helps/{install,update,remove,search,publish}.ts); e2e-тесты в sandbox (mkdtemp + chdir): install дописывает `dependencies`, remove чистит манифест+lock+`tsc_packages/`, update резолвит из манифеста. Provenance-номера строк в dictionary.json надо перепроверять после КАЖДОЙ правки 00.2.2/00.2.4 (help-листинг = строки с командами; сдвиг на ±N строк ломает provenance, но не тесты — тесты сверяют CLI против description-строк). 2026-11-07 (#255) алиасы `b`/`t`/`l`/`s`/`p`: `COMMAND_ALIASES` + 5 строк данных, help-листинг `cmd (x)`; `run` сознательно без алиаса — `r` закреплён за remove (npm-семантика); попутно восстановлен регресс #254 (`Generate .d.tsc declaration files` — `.d` обронили в helps/help.ts и 00.2.2). УРОК: сьют спавнит `dist/index.js` — прогон против стейлого dist прячет регресс, ВСЕГДА `pnpm build` перед cli-сьютом. 2026-11-08 (#256) команда `format` УДАЛЕНА (breaking), форматтер = `lint --format`: дополнительное действие после линта (`--fix` фиксы → форматирование, одной записью in-place), exit-код НЕ меняет (warning остаётся → exit 1 при отформатированном файле, побег `--fix`); parse error → файл не трогаем; движок — чистая `format(src)` в `packages/cli/src/formatter.ts`, статический импорт в `runLintCommand` (cli/commands/source.ts), `runFormatCommand` удалён; правила линтера: prefer-const (warn), no-unreachable (err), no-unused-var (warn — добавлен в книжную таблицу, был недокументирован); книга: 00.7.9-format.md удалена, контент в 00.7.8-lint.md, главы 00.7.10-17 → 00.7.9-16 (15 команд), provenance словаря перенумерован; corpus: 13-build/format → 13-build/lint/format-* (idempotent был сломанным compile-only кейсом — стал настоящим shell-кейсом, П6), 16-tooling/format на новую команду, fixed `greet` unused. 2026-11-10 (#259) `doctor` (16-я команда): dictionary += doctor (+`--project/--tools/--fix`, provenance 00.7.17); юниты (RECOMMENDED_TOOLS/profileFromBuilds/suggestManifestAdditions/msvcDetect через DI-probe/vswhere/readdir, parseRegistryLatest/compareVersions/formatUpdate/fetchLatestNpm с фейковым fetch, pathFixCommandWin); e2e non-TTY (env `TSC_DOCTOR_NO_UPDATE=1` — гейт сетевого вызова) и interactive (env `TSC_DOCTOR_INTERACTIVE=1` форсит вопросы под пайпом + `runCli({stdin})` — pipe write-then-close). ВАЖНО: readline для piped-ввода НЕ годится — `rl.question()` не буферизует строки без активного вопроса (пiped 'y\na\ny\n' теряет всё после первого ответа; EOF закрывает stdin → промис висит → event loop пуст → тихий exit 0) — `cli/doctor/prompt.ts` держит собственную очередь строк (pending[]+waiter+flush, EOF→''→дефолты). Exit-контракт: 0 чисто / 1 есть `[!]`+`[x]` required+манифест-диагностики; `[~]` optional не считается; применённый фикс снимает проблему |
| 13-build/platform | 277p/0f (277) | Platforms-as-packages suite (эпик #260, 2026-11-10..12): platform-секция манифеста, правила имён, каталог реестра, install/remove lock-владение, тулчейны (#282: PATH-источник только для рукописного пина `builds.<n>.toolchain` — дефолт (avr→avr-gcc, иначе clang; android→ndk-clang, ios→clang) и capability профиля isolated-only, нет кеша → ConfigError install-or-pin; consent `decideToolchain` env `TSC_TOOLCHAINS=always/never`, системного детекта нет; кеш `~/.tsclang/platforms` — PATH-prepend спавнов + абсолют в cmake, #271; env `--command` #272: `TSC_C_FILE`/`TSC_TOOLS`/`TSC_PLATFORM`), doctor-секция Platforms, визард первого запуска (#274: гейты — `TSC_WIZARD=off/0`, TTY = `opts.tty ?? TSC_WIZARD_INTERACTIVE==='1' ?? stdin.isTTY`, нет `~/.tsclang`; маркер wizard.json пишется ДО установок; `maybeRunWizard()` в `async main()` ДО диспетчера), эталонные платформы (#275/#276: REFERENCE_PLATFORMS-цикл per-platform `version`/`tag` — с 0.4.0 версии эталонов разошлись: desktop 0.4.0/clang/toolchains-v2, avr+wasm 0.3.0/v1; каталог↔архив sha/состав/не-протухание + краш-тест desktop через msys2-обёртку; фикстуры каталога обязаны править `versions[].location.url` вместе с плоским — иначе честный desync #280), `runtimeHeader` (#277 core: override include, wasm-дефолт, паттерн-валидация в parsePlatformDecl), бандлы тулчейнов (#278: toolchains-секция → профильные репо, sha-контракт; opt-in `TSC_E2E_BUNDLES` — download→build, desktop-кейс `hello isolated clang`; сетевые ошибки: body-освобождение + таймеры + exitCode-паттерн; e2e-багфиксы: runtime.h +`<avr/io.h>` под `__AVR__` (UART-регистры console_uart), findIsolatedToolchain понимает bundled tools (`avr-objcopy` живёт в bin/ бандла `avr-gcc`), wasm `--js-library runtime_wasm_lib.js` (env.log для emcc)), platform update (#279: `planPlatformUpdates` installed×каталог — только строго новее, даунгрейда нет; перестановка = install-ядро `applyPlatformArchive` с владением; не-TTY без `--yes` только печатает доступные; старые каталоги тулчейнов НЕ удаляются — воспроизводимость пинов). #283 (2026-11-14): REFERENCE_PLATFORMS += android (0.1.0, ndk-clang, repo platform-android/тег toolchains-v1, `downloadsAtLeast: ["win32-x64"]` — поэтапный роллаут posix-бандлов, тест ужесточится с 0.1.1) и ios (instruction-mode: `toolchains: null` → манифест БЕЗ toolchains-секции, Xcode CLT и есть тулчейн; секция опциональна у валидатора, но каждая запись требует ≥1 download); bundle-e2e += android (TSC_E2E_BUNDLES=android: качает 722МБ ndk-clang@30.0.16248370 win32-x64 из релиза platform-android, build --build android, ELF-проверка артефакта: magic 127,69,76,70 + e_type ET_DYN(PIE) + EM_AARCH64 — кейс гейтен по `osArch` под HOST_OS_ARCH). e2e спавнят dist → `pnpm build` первым. #287 (2026-11-15): REFERENCE_PLATFORMS переехал на per-toolchain `{name, repo, tag, downloadsAtLeast}` — android 0.2.0 несёт ndk-clang@v1 + libuv@v2, ios 0.2.1 — libuv@v1 собственной репы platform-ios (только darwin-arm64, ассет тот же mobile — байты задублированы); url-проверка на КАЖДОЙ download-записи поймала, что posix-clang desktop — .tar.xz (старый тест смотрел только win32) → формат-чек `tar.gz|tar.xz`; libuv-кейс в bundle-e2e: layout include/+lib/<triple> с `!<arch>`-магией + второй билд `--build android-async` линкуется через изолированный libuv |
| 00-intro/book | 105p/0f/2xf (107) | Book coverage suite (#257): каждый код-сэмпл/тезис глав 00.1–00.7 → engine-тест (compile/run/CLI/lexer). Вход: `pnpm test:engine packages/tests/test/spec/00-intro/book`; полный прогон бить на фазы (`-t 00.1 00.3 00.4` / `-t 00.5 00.6` / `-t 00.7`). xfail: std/net serve + std/fs readFile (#257/#209 — модули stdlib не компилируются). xfail #233 (неизвестный `@`) снят 2026-11-30 — декоратор на не-объявлении теперь SyntaxError парсера, тест зелёный. Аудит 2026-11-29/30: тесты таблицы концепций 00.1.4 (Ref/Arc/Weak/readonly + Mut из #310) удалены — таблица не содержит кода, book-сьют тестирует только код книги; язык покрыт corpus (04-ownership/arc, 07-classes) и spec/04-ownership. Оба замка (mut-параметр, Shared<T>) 2026-11-30 ушли в corpus: mut-param-reject уже был, Shared<T> → 04-ownership/arc/err-shared-unknown-type. 2026-12-18 (#289 финал): +2 теста — pipeline-порядок против compile.ts (lex→parse→[optimize]→checkSemantics→codegen, монотонность indexOf + `if (opts.optimize)`) и файлы фаз; книга 00.3.1 синхронизирована (semantics зовётся из compile.ts, не из codegen); тезисы validate-config 00.7.7 закрыты corpus-кейсами 13-build/validate-config (semver / strict-правила / library+main #253) |
| 01-lexing/book | 6p/0f (6) | Book coverage suite (#289 п.17, b87b1781): глава 01.1.1 — таблица токенов `let x: i32 = 42` (типы/позиции против живого `lex()`), `KEYWORDS.has("let") && !has("i32")` (#257), последний токен EOF, unterminated string → throw. Токен НЕ экспортируется из @tsclang/compiler — тест берёт живой токен из lex(), не конструирует |

Known bugs are marked `test(name, fn, { xfail: '#NNN' })` — counted as `xfailed`, excluded from pass/fail and exit code; XPASS prints loudly (marker → remove). Entry point: единый CLI-раннер `pnpm test:engine packages/tests/test/spec/<section>` (селективно — `-t`).

| Section | Tests | Topic |
|---------|-------|-------|
| 02-syntax | 161 | Arithmetic, variables, formatting |
| 03-types | 615 | Numbers, enums, tuples, null (fold/E120 #314), literal unions (string/bool/numeric), generic aliases |
| 04-ownership | 302 | Ownership, Arc, Weak, Clone, env pool, self-ref array fields (#388), deep clone (#387), drop-matrix (#399) |
| 06-functions | 157 | Functions, closures, overloads, ARC env, nested fn, #298 env-иерархия, stack-env #336, var-TDZ #333 |
| 08-collections | 359 | Arrays, Map, Set, strings, Array_ move semantics (#360/#361), array-поле (#386) |
| 09-errors | 194 | throws, try/catch, bare-throws, manual Result (#318), scope-exit матрица mx-* (#353/#354), throws-class contract (#355 п.2), Arc value-slot (#370) |
| 14-stdlib | 422 | console (#461 print enum), Math, Date, JSON, std/* (net #338, hal DMA #340), per-specialization static/hash map (#363/#364), drop()/death points + @alloc (#399), arena (#399 s3) |

### Deferred / NOT YET

- IR/SSA pipeline (post-self-hosting)
- Borrow elision for field access
- Full Descriptor API, FnPtr, auto-constructor
- instanceof narrowing, full grapheme segmentation

### Project tracking

- **Branch:** `develop` on `https://github.com/tsclang/tsclang.git`
- **Open:** #23, #30–#31 (IR), #32 (bindgen), #33 (QNX), #47–#50 (self-hosting), #72–#82 (epics), #178 (AsyncMutex), #205 (spec audit — deferred to separate session), #207 (test-engine v2 P1: C-snapshot/platform-matrix/parallelism), #228 (recursive async → heap state machines, E307 interim), #232 (i64-min unary minus edge), #233 (unknown decorators silently ignored — incl. spec-documented @signal), #234 (inline `new` as Ref<T> arg → invalid C `&{0}`), #235 (@struct `new T(args)` silently drops args → `{0}`), #237 (mixed-type `==`/`===` e.g. `1 == "1"` → invalid C `int == String`), #260 (эпик «платформы как пакеты»; ядро готово 2026-11-11, остаток = #277), #277 (spectrum-пакет: z88dk/fuse, полноценный runtime_spectrum.h, API screen/beeper/keyboard, пакет @tsclang/spectrum; ядро-опция runtimeHeader сделана, 55359253), #371 (UAF: `new ErrClass(concatExpr)` — steal-контракт синтезированного `X_new` против call-site temp-release аргумента; следствие #369)
- **Closed:** #66, #67 (throws on methods), #69 (saturatingCast), #101 (no-lossy-cast + safe alternatives), #111 (Number.*), #132–#137 (test engine), #149 (monorepo consolidation), #150–#152 (Phase 2 typing), #153–#165 (Phase 2.4 functional passes — Variant E), #166–#172 (pre-existing test failures + Phase 2.4 Step 0), #173 (named fn .map() type inference), #174 (string concat 2-op leak + Return cleanup flush), #175 (escaping closure ref/mut compile error), #176 (recursive + mutual type alias forward declaration), #177 (run.ts warning print + expected.no-warning), #179 (warnings), #180 (decimal types), #206 (test-engine repair), #208 (semantic checks E121–E124), #220 (bigint n-suffix literals, fed0d08a), #223 (value matrix v2 + suites, b4da8132/10ca689b/d73b024e), #224 (isize %d truncation, da31f22b), #225 (usize range check, cd45699c), #226 (truthy !array invalid C, dd2a8348), #227 (closure inferCall ret type, 3970fde3), #229 (isize range check, 9c5049ca), #230 (unicode identifiers + mangling, 36542fb4), #231 (bigint mixing, see above), #236 (@struct on all platforms, 5b584ae4), #257 (покрытие книги 00-intro тестами: сьют 105p/5xf + 4 фикса компилятора — field defaults, compound literal на `new X().v`, фантомный `mut`-параметр, ленив-инстанциация Map). Bonus fix without issue: `number`-target literal checks in semantics (cc63e4ce). Эпик #260 «платформы как пакеты», фазы 0–4 (2026-11-10..11): #261 (манифест platform-секции + publish-фильтр .h/.cmake), #262 (.d.tsc-видимость пакетов), #263 (генератор имён, docker-модель), #264 (приоритет tsc_packages над built-in + дедуп loadProfile в runner), #265 (диспетчер группы platform), #266 (search/list), #267 (install + lock-владение), #268 (remove), #269 (corpus e2e), #270 (скачиватель тулчейнов), #271 (потребление изолированных тулчейнов), #272 (env TSC_C_FILE/TSC_TOOLS/TSC_PLATFORM), #273 (doctor Platforms), #274 (визард первого запуска, 7d7f93ef), #275 (@tsclang/desktop + реестр in-repo + краш-тест, d84eb67a), #276 (@tsclang/avr + @tsclang/wasm + needs-tools маркер, 94f71277), #318 (Result typecheck: manual Result handling, Result-as-value = E415, console без implicit unwrap — см. §13), #312 (матричная инфраструктура add-пилота до dry-run: manifest core H4/M8 — 4338ec81, operand-дескрипторы H9/H11 — 5f51a69a, независимый completeness H10 — aa75fdb0, carrier 10⁵ + backendForTarget-мемоизация — 2aa2a7b5; CONTRACT v1.8 §6.2/§3.3), #322 (decimal overflow: defined raw wrap на scaled integer — binary/compound `+`/`-` unsigned-cast паттерн + точная BigInt-литерал-конверсия; ADD-F006 закрыт), #343 (numeric literal types — typedef-носитель, `type N: T` синтаксис, E101/E114/E109; см. счётчик выше), #344 (bool literal types — true|false→bool, opt_bool с null), #346 (generic type aliases — AST→AST мономорфизация; см. §25), #363/#364 (per-specialization static/hash map, 916ea64e — см. §30), #365 (promoted static split-init, cee78739), #368 (promoted static `new @heap`, c96c6880), #369 (extends Error вне throws — ownership-механика + X_new синтез, 9368ed67 — см. §31), #370 (Arc value-slot Result: extraction = move + release, 307059cf — см. §31), #388 (self-referential/generic массив-поля — fwd-typedef + cascade free-макрос + param-array heap-copy; см. §48), #387 (@heap + Arc deep clone — указательная X_clone + роутинг; см. §49), #389, #391, #392 (контекстная типизация method-args / владение inferred Arc / каскад @heap-полей — см. §50), #396 (over-retain свежего RHS — см. §51), #394 (universal drop: единая X_free + universal array ownership; #395 растворён в Ф3 — см. §52), #398 (эпик «async: unify promise model» — Ф1–Ф4 + доделка Ш1–Ш4: real sleep wall-clock, FFI extern-poll, repeat-await slot-sharing, mixed-consumption E415 + первый W006-кейс — см. §61–§65, §67; #383 TS-parity repeat-await закрыт в Ш3)

---

## 9. Gotchas

- **AVR `int` = 16-bit.** Use `%ld` + `(long)` for i32.
- **`%lld` unsupported** on avr-libc → `no-i64-print` auto-enabled.
- **`capacity = 0` = non-owning array** (view/slice). Mutating = UB.
- **`new Array(N)` → length=0** (NOT N like JS).
- **Spread/destructuring = ALWAYS copy.** Source stays alive.
- **`==` is `===`** — no type coercion.
- **`undefined` = `null`** — synonym.
- **Async `switch` → `if/else if`** (can't nest C switch).
- **`Ref<T>` across `await`** = E051 error.
- **`_ensureXxx()` pattern** — ALWAYS use lazy guards.
- **Class field defaults (#257).** `new Box()` класса без ctor → brace-инициализатор `{ .v = 7, ... }` (без дефолтов — `{0}`); доступ `new Box().v` оборачивается в C99 compound literal `((Box){ .v = 3 }).v` (конец case 'Member' в dispatch.ts). `tsc_arc_alloc` = calloc → поля без дефолтов уже нулевые: `emitArcFieldInits` (vardecl.ts, обе Arc-ветки) присваивает ТОЛЬКО поля с дефолтами, сразу после alloc. Пользовательский ctor заменяет дефолты целиком.
- **Map-инстанциация ленивая (#257).** runtime.h содержит только `TscMap_string_i32` + `TscMap_string_string`; любой другой K/V-суффикс обязан быть сэмитлен `_ensureMapStruct(suffix)` — теперь из ОБЕИХ точек: codegen `new Map()` (new-expr.ts) и inferType Map-ветка (infer.ts). На static-аллокаторах (avr) `new Map<K,V>()` без ёмкости = E301 → `new Map<string,i32>(32)`.
- **`mut`-модификатор параметров = parse error.** `function f(mut x: i32)` → `'"mut" parameter modifier is not supported; use "x: Mut<T>" instead'` (parser.ts). Раньше парсился в фантомный параметр `mut` → невалидный C. Книга 00.1.4 синхронизирована с компилятором (#258, closed). `mut`/`move` на class-ПОЛЕ = parse error (#427, b212b80a): модификаторы method-only, на поле молча проглатывались → явный err с подсказкой (`Mut<T>` / move-методы).
- **AVR async-лестница (#257).** Профиль avr: async='none' → любой bare `async fn` = E303; с `--async state_machine` (engine opts `{async:'sm'}`) async-функции должны быть `@static`, а `main` — с явным `: void` (иначе E301); SM-`main` эмитит `int _result` только при типе возврата `void` (не `Promise<void>`) — на обоих таргетах. CLI: флаги `--async`/`--allocator` OVERRIDE загруженный профиль (d496ae47, #289 п.11) — раньше при `--target avr` флаг молча игнорировался (E303 вместо SM); guard static+libuv→none сохранён; неизвестные значения мягко нормализуются (async→libuv, allocator→heap).
- **Defined wrap for signed integers** — `+`/`-`/`*` emit unsigned cast to eliminate UB.
- **`*/` внутри C-комментария** (`tsc_out_*/tsc_err_*`!) преждевременно закрывает `/* */` → «stray '#'» каскадом. В комментариях C-кода писать «tsc_out and tsc_err family».
- **Повторный анонимный `typedef struct {...} X;` = conflicting types** (новый тип, не redeclaration). opt_u8 определён в runtime.h — не дублировать в std-заголовках; кодоген никогда не эмитит opt_u8 (initial `_emittedOptStructs`).
- **Git Bash × WSL / MSYS2 gcc:** `$f` в `wsl bash -c "..."` интерполируется Git Bash ДО wsl — многострочные скрипты писать файлом + `MSYS_NO_PATHCONV=1` для wsl-путей. Голый `gcc` из Git Bash молча падает (exit 1, пустой stderr — cc1.exe требует MSYS2-рантайм), но ЯВНЫЙ вызов login-bash работает прямо из Git Bash: `C:/msys64/usr/bin/bash.exe --login -c 'export PATH="/mingw64/bin:$PATH" && cd /c/dev/fwmakc/tsclang/<dir> && gcc input.c -o x.exe -I../../packages/compiler/src/runtime -lpthread -lm -lws2_32 -std=c11 && ./x.exe'` — так же делает раннер (msys2.ts); arm-ветку runtime.h — `wsl gcc -fsyntax-only -D__arm__ -DTSC_CONSOLE_UART`.
- **safe-math try/catch** — integer arithmetic in `safe-math` mode requires guard.
- **Context typing (Phase 2.3+2.4 COMPLETE).** Context class has 185 typed fields, NO `[key: string]: any`, ZERO `any` in compiler. All codegen logic is **free functions** (`emitFoo(ctx, ...)`), not mixin objects. No `Object.assign`, no declaration merging, no `fn.bind(ctx)`. `TypeChecker` deleted. ~232 delegating methods on Context are the **dependency inversion layer** (breaks ESM circular imports between subsystems). `@tsclang/ast` provides AST types: `Program`, `Expression`, `Stmt`, `Token`, `SymbolInfo` (with index signature for dynamic codegen props). Pipeline entry points typed: `parse(): { ast: Program, errors: TscError[] }`, `codegen(ast: Program, ...)`.
- **`implements_` runtime type.** Parser returns `string` for simple interfaces, `{ name: string; typeArgs: TypeAnn[] }` for generic ones — runtime is `(TypeRef | string)[]`. Use `_implName()` helper in `class.ts` to normalize.
- **Package model (monorepo).** All packages build to `dist/` (`.js` + `.d.ts`). Exports: `types`→`dist/*.d.ts`, `default`→`dist/*.js`. Run `pnpm build` after changes before testing via built JS. `pnpm tsclang` runs built JS (`node dist/index.js`); `pnpm tsclang:dev` runs from source via tsx (no build needed).
- **CLI runtime root.** `packages/cli/dist/index.js` (source: `src/index.ts`) resolves `COMPILER_ROOT` via `createRequire(import.meta.url).resolve('@tsclang/compiler')` to find `runtime/` + `profiles/` (they live in the compiler package, not cli).
- **gcc on Windows = только через MSYS2 bash (test-engine).** Прямой `spawnSync('gcc')` из node молча умирает (status 1, пустой stderr — cc1.exe требует MSYS2 runtime). Все вызовы gcc-бэкендов идут через `test-engine/src/compilers/msys2.ts` (`bash --login -c` + `/mingw64/bin` в PATH + `toMsysPath`); старый `runner.ts` импортирует те же хелперы из `@tsclang/test-engine` (дедуп, #206 шаг 1). Селф-тесты движка: `pnpm test:engine:lib` (пишутся с нуля по #206, шаг 10); любые сьюты — CLI-раннер `pnpm test:engine <путь> [-t подстрока…]` (#309, CONTRACT §6.1). `file()`/`compile(path)` резолвят пути от файла-вызывающего (stack-based `callerDir()`, обе формы кадров — file:// и виндовые пути; #206 шаг 3) — cwd не важен, `pnpm --filter` работает.
- **`_postStmtCleanups` in Return.** All Return paths in `control-flow.ts` now call `_flushPostStmtCleanups` before the actual return. Previously, temps created during return expression evaluation (e.g. string concat with non-String operand) were leaked. If adding new Return paths, always flush post-stmt cleanups before the return.
- **Named fn callbacks in `.map()`.** `infer.ts` handles both `Arrow` and `Ident` callbacks. Codegen (`_extractCallbackFn`) already worked — only type inference needed the fix. String array callbacks still have calling convention mismatch (macro passes `String *`, named fn takes `String` by value) — use arrow functions for string arrays.
- **Closure env-forwarding convention (#290 phase 1, 2026-11-15).** EVERY fn stored in `tsc_closure.fn` has signature `ret(void *env, params...)`; the call site always forwards `.env` first: `((ret (*)(void *, ...))f.fn)(f.env, args)`. `hoistArrow` lambdas take `void *_env` (ignored); plain functions get a compiler-generated `_fn_adapter` (prototype in lambda section, body in the NEW late section after topLevel — `ctx.addLate`, because lambdas emit before user functions). External C-API callbacks (libuv timers, fs.watch, ws.on*, promise inline paths) keep their old no-env convention — the compiler wraps env-lambdas/closures into `_adapter` functions (`envFnToPlainAdapter` in closures.ts, staging globals `_tsc_cb_env_N`/`_tsc_cb_val_N` for env/value). `funcPtr` on TypeFunc PARAMS was removed (func.ts) — was the root cause of calling closure params without env (UB: garbage register). Deferred anon object literals captured by a closure are materialized inside `hoistClosure` into `preLines`, emitted at all 6 closure-creation sites before the env `tsc_malloc`.
- **Closure env = ARC value (#290 phase 2, 2026-11-16).** Every compiler-generated env struct starts with `tsc_env_hdr { int _refcount; void (*_destroy)(void *); }` (closures.ts `envFields.unshift`; envInit `._hdr = {._refcount = 1, ._destroy = <destroy>}`). runtime.h has `tsc_env_retain` (NULL-guarded `++`) and `tsc_env_release` (`--==0 → _destroy(env) + tsc_env_dealloc` (heap: free; embedded: pool)). Destroy fns NO LONGER call `free(env)` themselves — generated in closures.ts. Ownership rules (vardecl.ts / assign.ts / control-flow.ts): creation rc=1 + `_registerCleanup('tsc_env_release(x_env)')`; copy from Ident → `tsc_env_retain` + own cleanup; factory Call result → move, cleanup only; reassign `x = rhs` → `{ void *_old_env_N = x.env; x = rhs; [retain if rhs is borrowed Ident]; [x_env = x.env mirror if _closureEnvName]; tsc_env_release(_old_env_N); }`; closure params = strict borrow (NO arg-retain/param-release — arg-retain without param-release leaks per call, param-release can't flush in void fns); `return ownedIdent` suppresses cleanup (move), `_emitRetainIfNeeded` retains borrowed Ident/Member/Index closure returns; array literal elems: Ident elem → retain, Call elem → move, array cleanup releases per-elem. Cleanup matchers must recognize `tsc_env_release((x.env)` forms — `_suppressCleanupFor`/`_hasCleanupFor`/`_registerCleanup` include `(${varName}.env)`. Keep-alive leaks BY DESIGN (release would be use-after-free): staged `_tsc_cb_env_N` (promise.then/catch/finally, setTimeout/setInterval adapters), arg-position closure temps, discarded factory calls. Set.forEach now wraps its hoisted lambda in `envFnToPlainAdapter` (stdlib.ts) like arrays do — any NEW C-API callback site must do the same, raw `_lambda_N` no longer matches `void(*)(T)`. `return ownedIdent` emits func cleanup BEFORE `return` (was after → dead code leak).
- **Static env pool — embedded (#290 phase 3, 2026-11-16).** Under `#ifdef TSC_EMBEDDED`, runtime.h provides `tsc_env_alloc/tsc_env_dealloc`: a first-fit free-list with block splitting + address-ordered coalescing over `_tsc_env_pool_u` (a union of the byte array + block type for alignment) — NOT a ring buffer. Desktop/heap profiles get `#define tsc_env_alloc _tsc_xmalloc`. `tsc_env_release` deallocs via `tsc_env_dealloc`. Codegen: ALL 8 env-creation sites emit `${ctx._envAlloc()}(sizeof(...))` — `'tsc_env_alloc'` iff `ctx._optsAllocator === 'static'`, else `'tsc_malloc'` (desktop snapshots unchanged). `hoistClosure` accumulates `ctx._envPoolBytes` (hdr 2×ptrBytes + `_stackSizeOf` per captured field + 8 slack, capturing closures only); final emit pushes `#ifndef TSC_ENV_POOL_SIZE / #define TSC_ENV_POOL_SIZE <max(64, 2×sum)> / #endif` BEFORE `#include` (same slot as TSC_SCHEDULER_LIBUV), guarded by `allocator === 'static' && !capabilities.runtimeHeader && target !== wasm` — custom runtimeHeader platforms ship their own runtime and would not compile tsc_env_alloc. Exhaustion panics `panic[E403]: env pool exhausted: need N bytes, M in use, pool K bytes; raise TSC_ENV_POOL_SIZE` (stderr — on simavr the UART is stdout, so the message shows via the 2>&1 probe; corpus can't assert it because the runner treats non-zero-exit-no-stdout as infra failure). Corpus: 04-ownership/closures/env-pool-avr (profile avr → metaToOpts feeds allocator:"static"; avr-gcc+simavr, WSL). Regen scripts MUST translate meta.json → opts (profile allocator/target) or static-profile emission silently degrades to tsc_malloc (_regen290.mjs does this inline).
- **Spec-suites gotchas (02-syntax).** Import engine as `@tsclang/test-engine` (NOT `@tslang` — dead name from early commits). Исполнение — только CLI-раннер `pnpm test:engine <путь>` (единая дверь, CONTRACT §6.1): per-folder `run.ts` + `printSummary()` удалены (#309) — прямой запуск .test.ts ловит process-exit хук движка (armExitHook), пустые прогоны = guard-ошибки. Engine `run()` normalizes CRLF → LF (Windows text-mode stdout). Console prints closure as `null`/`[Function]` (console.ts). Default init: pointer ctypes get `= NULL`, structs `{0}` (vardecl.ts `_visitVarDecl`).
- **Parser recovery debris (matters for `semantics.ts`).** `keyof T` in value position → `Ident('keyof')` + stray `ExprStmt(Ident)`: skip Ident `keyof`, skip bare ExprStmt of known type names. BigInt `n`-suffix literals are FULLY supported since #220 (lexer TK.BIGINT → ast `litType:'bigint'` → i64/u64 only; type-position/enum/match patterns rejected by parser; E124 elsewhere) — the old "number + stray Ident('n')" parse bug is gone. Destructuring patterns from parser are FLAT, not AST-typed: import `names` = plain strings, obj pattern = `{name, alias?, defaultVal?}[]`, arr pattern = `{name?, rest??}[]|null`, ForOf binding = `{kind:'Ident'|'ObjPattern'|'ArrayPattern', ...}` — use `declarePatternItems()` in semantics.ts, don't switch on AST kinds. Match patterns: `MatchObjLit {discriminators, fields: string[]}`, `MatchClass {className, fields}`, `MatchTuple {elements}` with `MatchIdent {name}`.
- **`declare function` returning `Promise<T>`** now emits the `Promise_T` typedef via `_emitPromiseTypedef` in `visitDeclareFunction` (dispatch.ts) — nothing else emits it for bodyless externs, and the extern line alone doesn't compile.
- **Async divert-инфраструктура — порядок эмиссии (#354, #355).** `_asyncTryCatchDivert` живёт на ctx только внутри try-блока async fn: любой новый await-сайт (Promise.all items, spawn join, таймеры) обязан либо эмитить divert до чтения `.value` + записать сайт в `_asyncDivertSites` через `_recordDivertSite`, либо явно уходить в autoprop вне try. Bind/free-слот = последний **throws**-await по `actx.awaitMeta` — если awaitMeta не запушен (забыли, как было у Promise.all), tryCanFail/freeFn молча деградируют. Патч сайтов идёт по `lineIdx` плоского массива `lines` — стабильно, пока lines только растёт push'ом (вставка/удаление строк между записью и патчем сломает индекс); сайты try потребляются ВСЕ при совпадении `k === K` (splice до фильтрации — иначе не-throws записи зависают до конца функции). `_walkSpawnThrows` (program.ts) делает spawn-throws классы полноценными throws-классами → их `_new` синтезируется ОДНОСТРОЧНИКОМ в typedefs (не обычный многострочный ctor с `self`) — семантика идентична, но expected.c таких классов меняется (thread-throws реген). **П.11 (#355):** пользовательский ctor throws-класса приоритетен над синтезом (class.ts: hoist `const ctor = methods.find(name==='constructor')`, синтез только `if (needsNew && !ctor)`, спец-ветка isThrowsClass-методов УДАЛЕНА — throws-классы идут общим путём `emitMethod({...ctor, name:'new', returnTypeOverride: cname})`); ctor-эмиссия переезжает из typedefs в fn-область (после Result typedefs) — regen.expected меняет форму; call-site `hasCtor`-ветка (new-expr.ts) стоит ДО throws-ветки, поэтому до фикса call с реальными аргументами звал синтез-однострочник = невалидный C.
- **`_ensureClassFree` циклы (#354, #355 п.8).** Флаг эмиссии `_classFreeEmitted` ставится ДО скана полей — рекурсивные/циклические class-поля не зацикливают каскад (back-edge дропается). #355 п.8: value-циклы полей отвергаются E129 (прексан-DFS в program.ts после Phase A) — для валидных программ back-edge в `_ensureClassFree` недостижим; @heap-классы дропаются той же `X_free` (#394 Ф3 упразднил `_ensureHeapDestructor`): string-release по значению handle (БЕЗ `&`), nullable-@heap-поля каскадят `X_free(p); tsc_free(p)` (#392), чужие указательные поля НЕ каскадируют (alias-без-владения — узлы дропаются своими владельцами-локалями). DU-поля (discriminated union) получают per-tag каскад (#355 п.7): DU-ветка строит `classByTag` (классовое поле → теги по `tagVariantFields`) — `${freeFn}(&self->f)` в кейсе активного тега рядом со string-release; поле нескольких вариантов освобождается в каждом теге (активен один arm). Хелпер класса эмитится раньше consumers (`_classFreeEmitted` ДО `_ensureArrayMacros`, т.к. `tsc_array_push_X`/`tsc_array_free_X` ссылаются на `X_free`).
- **Import-резолвер: depPath=null — ровно три легальных гейта (#306 + follow-up).** В цикле импортов compile.ts нерезолвившийся импорт — throw TscErrorBag `cannot resolve import ... from <файл>` с перечнем кандидатов; continue остаётся ТОЛЬКО для: (1) `source.startsWith('std/')` — ЛЮБОЙ std/*-импорт (STDLIB_MODULES покрывает лишь функциональные модули, биндимые stdlib-реестром на кодгене; `std/buffer`/`std/math` — глобальные типы/объекты кодгена Buffer/DataView/Math, работают и без импорта — их импорт декоративный, несуществующий `std/foo` вернётся к E419 на использовании символа); (2) `STDLIB_MODULES[source]` (подмножество (1), оставлен как явный маркер реестра); (3) ambient-декларация `declare module "<source>"` в том же файле (TS declaration merging — импорт биндится локальными типами/extern-прототипами, dep-файла не существует). Цепочка резолва относительных импортов: точный путь → `+ '.tsc'` → `/index.tsc` — явный суффикс в source (`'./a.tsc'`) резолвится в сам файл, не в `a.tsc.tsc`.
- **Entry-файл: явный top-level `main();` = E424 (#297).** Top-level код entry становится телом C main; объявленная non-async/non-generator `function main` получает cname `_tsc_main` + автоматический вызов в конце (условие в func.ts). Явный top-level `main();` инлайнился бы рядом с авто-вызовом — двойные side effects — поэтому `SemanticChecker.checkExplicitMainCall` (запускается ПЕРВЫМ в run(), до collectTypeNames) даёт E424. Гейт вооружается ТОЛЬКО собственным FuncDecl 'main' с `!async && !generator` (Export-обёрнутый считается) — зеркально условию авто-вызова: `async function main` авто-вызова не получает, её явный вызов легален (фикстура bundle-e2e android-async). Plumbing: checkSemantics получает `opts.entryFile = !opts.libraryMode` — deps компилируются в libraryMode, их main легален. Легальны также: вызовы main из других функций, рекурсия внутри неё, main как value, импортированный main (нет собственного объявления → нет авто-вызова).

---

## 10. Quick Reference: Task → File

| Task | File |
|------|------|
| Add AST node | `packages/ast/src/ast.ts` |
| Add statement | `stmt/index.ts` + `stmt/*.ts` |
| Add expression | `expr/dispatch.ts` + `expr/*.ts` |
| Add array/Map/Set method | `calls/stdlib.ts` + `types/infer.ts` (free functions) + `runtime.h` |
| Add stdlib module | `stdlib-registry.ts` (free functions) + `calls/call-dispatch.ts` |
| Add builtin (console, Math) | `stdlib-registry.ts` + `calls/builtin.ts` |
| Add type annotation | `types/resolve.ts` + `types/infer.ts` (free functions) |
| Add decorator | `top-level/decorators.ts` + `parser.ts` |
| Add platform profile | `profiles/<name>/index.d.tsc` + `profile-loader.ts` |
| Add platform package (reference) | `packages/platforms/<name>/` (manifest + index.d.tsc) → publish → `packages/registry/archives/` + catalog.json (флоу — `packages/registry/README.md`; тест reference-platform держит синхрон) |
| Add strict rule | `codegen.ts` (_strictRules) + relevant file + spec |
| Fix borrow error | `codegen.ts` + `stmt/vardecl.ts` + `expr/assign.ts` |
| Fix async codegen | `async/scan.ts` + `async/async-stmt.ts` + `async/async-emit.ts` |
| Add test | `packages/tests/test/cases/<NN>/<feature>/<name>/` |
| Run tests | `pnpm tsx packages/tests/test/runner.ts 03-types` |
| Compile manually | `node packages/cli/dist/index.js build input.tsc --out-dir .tsclang-tmp/` |

---

## 11. CLI Architecture

`packages/cli/dist/index.js` (source: `src/index.ts`) — slim dispatcher (lives in `@tsclang/cli`, separate from the compiler library). Resolves `COMPILER_ROOT` via `require.resolve('@tsclang/compiler')` to locate `runtime/`+`profiles/` (those stay in the compiler package). Commands: build (b), debug, test (t), init, run, lint (l), explain, emit-dts, validate-config, install (i), update (u), remove (r), search (s), publish (p), lsp, doctor — 16 команд (#256 убрал format; #259 добавил doctor). `doctor` — первая async-команда (диспетчер: `void runDoctorCommand(...)`): отчёт Platform/Version/Update/Project/Toolchains; манифест-диагностики через `collectManifestDiagnostics(pkg)` (выделена из validate-config, config.ts — печать/exit остались в команде), недостающие builds/scripts через `suggestManifestAdditions` (дифф против `packageGenerate`-пресета), тулчейны по профилю из builds (desktop clang+cmake+опц. lldb / embedded avr / wasm emcc; #282: msvc-детект и рекомендация удалены — desktop clang/LLVM-only); фиксы спрашивают `(a)uto/(m)anual/(s)kip`, auto-провал → ручная инструкция; PATH-auto только Windows (`[Environment]::SetEnvironmentVariable("Path",…,"User")` через powershell.exe, НИКОГДА setx — обрезает 1024); Update = единственный сетевой код CLI (`registry.npmjs.org/tsclang/latest`, fetch+AbortSignal.timeout(3000), провал тихий; гейт `TSC_DOCTOR_NO_UPDATE=1`, форс-интерактив `TSC_DOCTOR_INTERACTIVE=1`). Форматтер — опция `lint --format`: дополнительное действие после линта (фиксы → whitespace, одной записью), exit-код линтера не меняет. Алиасы канонизируются через `COMMAND_ALIASES` (args.ts; `i`/`u`/`r` — npm/pnpm/bun #254; `b`/`t` — cargo-мышка, `s` — npm, `l`/`p` — мнемонические #255) в index.ts ДО всех проверок: `args[0]` переписывается каноническим именем, иначе `getPositional` вернул бы сам алиас как позиционный аргумент (он пропускает токен, равный имени команды). `run` сознательно без алиаса: `r` занят remove. `run` — именованные скрипты из `scripts` корневого манифеста, npm-семантика (#251; между #238 и #251 команда отсутствовала — была заменена на `build --emit binary --command`); `runDebugCommand` живёт в `cli/commands/debug.ts`; validate-config больше не отвергает library-манифесты (проверка была рудиментом run). pm-команды (#254, npm-семантика): `install <pkg>` дописывает constraint в `dependencies` (`manifestAddDependency` в pm/registry.ts, минимальный манифест при отсутствии файла; bare `install` = sync lock↔manifest c prune); `update` честно пересолвляет constraint из манифеста через mock-реестр (bare = все deps + prune, lock НИКОГДА не стирается); `remove` вычищает манифест+lock+`tsc_packages/<name>/` без Y/n (не установлен → exit 1). `resolveRange` понимает `*`/`latest` → последняя версия реестра; `semverParse` никогда не возвращает null (NaN→0) — валидность версии проверяют regex'ом `/^\d+\.\d+\.\d+$/` (lockEntrySatisfies).

Module map (all under `packages/cli/src/cli/` unless noted): `args.ts`, `help.ts`, `helpers.ts`, `flash.ts`, `toolchain.ts` (shared probes `toolAvailable`/`findTool`; PATH-кандидаты LLVM-first #282; `msvcDetect` удалён), `config-validator.ts`, `profile-loader.ts`, `cmake.ts`, `doctor/` (`recommended.ts`, `suggest.ts`, `version.ts`, `prompt.ts`, `pathfix.ts`), `commands/*.ts` (incl. `doctor.ts` orchestrator), `helps/*.ts`; top-level `src/`: `formatter.ts`, `index.ts`, `lsp/`.

---

## 12. Test Engine (`packages/test-engine/`)

- **API:** describe, test, expect (matchers), hooks (beforeEach/afterEach), 4-phase pipeline. `test(name, fn, { xfail: '#NNN' })`, `test.only/skip` (в дереве CLI-раннера `.only` = run error, H5), filter via CLI `-t <sub…>` / `TSC_TEST_FILTER`, JSON report (`--json[=path]` / `TSC_TEST_JSON`) with toolchain env (#207 P0). Конвейерные примитивы: `run()` (до исполнения), `build()` (tsc→C→C-компиляция БЕЗ запуска, #309 H1), `compile()` (только C); `backendForTarget(target)` + `backendAvailable(backend)` — target-honest селекция бекендов (B1: без пина `compiler` не-desktop таргет идёт через свой тулчейн, гейт и исполнение — один лукап; кэш probe на имя за процесс; с #312 сам `backendForTarget` мемоизирован по таргету: резолв desktop на win32 спавнит vswhere ~65мс — на точку в dry-run это 10⁵≈2ч, после мемоизации 2.2с; машина без тулчейна → null (`backend=none`), не throw).
- **`compile(codeOrPath, opts?)` резолвит target-профили (#257).** Второй аргумент (RunOptions: target/async/...) мержит capability-профили из `packages/compiler/src/profiles/<target>/` ровно как `run()` — до #257 compile() молча компилировал как desktop, и все target-зависимые утверждения были фиктивны. `run(code, opts)` принимает КОД (string), не путь. **Error-контракт един для `run()`/`build()`/`compile()` (#311):** фаза tsc — один код-путь (`compileToC`); реальные диагностики (`isTscErrorBag`) → `TscCompilationError` (extends Error) с форматом `[E101] message; …` (parse-ошибки без кода — текст); внутренние крахи, ошибки ФС (`ENOENT`) и прочие не-диагностики пробрасываются как есть — обёртка маскировала бы реальный класс и удовлетворяла эталон `{ kind: "error" }` (тихое зелёное). `toThrow(TscCompilationError)` работает на любом входе. Matchers: toBe/toBeGreaterThan/toBeLessThan/toContain/toMatch(строка как regex)/toBeTruthy/toBeFalsy/toBeNull/toBeNaN/toMatchC/toBeCloseTo/`not.*`; toEqual/toBeGreaterThanOrEqual НЕТ; `toThrow(ErrorClass, codeOrSubstring)` — первый аргумент обязательно класс. `lex`/`KEYWORDS` экспортированы из barrel компилятора для lexer-тестов.
- **Value matrix (`src/matrix.ts`, #223):** the single source of truth for per-type literal cases — `TypeCases { type, min?, max?, valid[], outOfRange[], invalidValues[], altLiterals[] }`, ALL values as string pairs (d8 `0` → `"0.00"`, u64 max via `n`-literal are not JS numbers). i64/u64 bounds are honest n-literals (post-#220); usize max is a plain literal (n-suffix is E124 for anything but i64/u64); usize `-1`/isize overflow are E101 (post-#225/#229); multi-char strings into char/u8 are E102. Every entry verified against desktop gcc (170-case probe) before extraction; `matrix.test.ts` guards structure. `filterValidTypes` lives here too (printf-safe types per profile: i16 deliberately stays at bits:8 — avr-gcc int is 16-bit). engine.ts re-exports both.
- **Dry-run manifest + независимая полнота (#312, CONTRACT §6.2):** `src/manifest.ts` — `generateManifest(register, {outPath})` (экспорт `./manifest`): регистрация сьютов без исполнения, потоковый JSONL чанками (память O(чанка)), эталон ровно раз на точку; дверь — CLI `--manifest[=path]`/env `TSC_TEST_MANIFEST`. Identity: `caseId` = `"<suite> > <names k=v, …> | strict=[a+b]|[], target=…, defaultNumber=…"` (уникален; дубль — именованная ошибка после сортировки); `executionKey` = `"backend=…|defaultNumber=…|observation=…|sourceHash=sha256:…|strict=…|target=…"` (поля по алфавиту; НЕ уникален — B3-группировка нескольких caseId на один прогон; backend — resolved `backendForTarget` (M8): имя или `none`; observation = kind эталона, compile<run). Файл канонически отсортирован по `(executionKey, caseId)`; повторный dry-run побайтово воспроизводим (JSONL + `manifest.summary.json`: caseCount/executionCount/suiteCount/byObservation/byTarget). `src/completeness.ts` — `checkManifest(path, expected?)` (экспорт `./completeness`): identity-форматы пере-реализованы независимо, генератор НЕ импортируется (mutation-самотесты = consistency lock); всегда ловит дубли caseId/malformed identity/executionKey-drift/порядок/счётчики summary; БЕЗ expected строит вселенную из наблюдаемых осей — слеп к исчезновению значения оси (документированный предел: CI обязан передавать декларации `SuiteExpectation[]`), с expected — полное декартово + двусторонний diff missing/unexpected. Carrier `test/manifest-carrier.test.ts` — синтетический DoD «10⁵ точек dry-run за секунды» (4 оси имён × 10 значений × 5 strict × 2 defaultNumber, уникальный source на точку; фактически ~2.2с; бюджеты 30s/120s абсолютные — ловят квадратичность, не бенчмарк машины), 10⁶ — пятая ось через env `TSC_CARRIER_MILLION=1` (иначе test.skip). **Готч:** carrier поймал регрессию — `backendForTarget('desktop')` звал `getDefaultCompiler()` на каждую точку, а на win32 это spawn vswhere (~65мс) → 10⁵ ≈ 2ч; лукап теперь мемоизирован по таргету + catch → null: машина без C-тулчейна даёт честный `backend=none` (manifest machine-independent), поведение исполнения не тронуто (у compileToBinary свой CompileError на null).
- **`toMatchC(expectedC?)` (#207 P1.5):** normalizeC() both sides; no-arg = file snapshots (`__c-snapshots__/<file>.jsonl` next to the test file, key = full test name; missing entry created, `TSC_SNAPSHOT_UPDATE=1` rewrites). Under `CI=true` a missing snapshot **fails** instead of being created (fresh checkout must not pass on an empty store); explicit update works under CI too. Secondary mode for codegen details invisible to behavior. `not.toMatchC` — inline only.
- **Backends:** gcc (MSYS2 on Windows), clang, msvc, avr-gcc, wasm, ndk-clang (android, #283), ios-sim (darwin-only, #283) (pluggable). Pure arg-builders exported for toolchain-free unit tests: `buildAvrCompileArgs` / `buildSimavrArgs` / `normalizeSimavrOut` (avr-gcc.ts), `buildEmccArgs` (wasm.ts — always `-DTSC_WASM -sWASM=1 -sSTANDALONE_WASM=1`, CLI `--emit wasm` parity), `buildNdkCompileArgs`/`androidTargetFlagFor`/`buildAdbShellArgs`/`parseAdbRunOut`/`adbHasDevice`/`ndkClangTool` (ndk-clang.ts; +`libuvDirsForTriple(triple)` из utils.ts #287: TSC_LIBUV-корень → {includeDir, libDir} при наличии include/ + lib/<triple>/libuv.a), `buildIosCompileArgs`/`iosSimTripleFor` (ios-sim.ts — triple по process.arch: x64→`x86_64-apple-ios16.0-simulator`, иначе arm64-сим). `mcu`/`freq` flow RunOptions → CompileOpts+RunOpts (#207 P1.6). Every spawn has a wall-clock timeout (compile 30s, run `timeoutMs` default 5s).
- **ndk-clang run-протокол (#283):** adb НЕ пробрасывает exit-код удалённого процесса → `adb shell '<path>; echo __TSC_EXIT:$?'`, `parseAdbRunOut` вырезает маркер (regex по концу вывода, CRLF→LF для legacy-транспортов; маркер пропал → success:false). Run: `adb push` в `/data/local/tmp/tsc_<pid>_<ts>` → chmod 755 → shell с маркером → `rm -f`. ABI авто-детект `adb shell getprop ro.product.cpu.abi` (arm64-v8a→aarch64-linux-android, x86_64 — для CI-эмуляторов; +API 28 suffix), кэшится на процесс — compile и run обязаны согласовать тройку. Тулчейн резолвится ТОЛЬКО через env (`TSC_NDK_CLANG`, `TSC_NDK_SYSROOT`) или PATH: у test-engine нет зависимости от `@tsclang/pm`/изолированного кеша — CI ставит NDK через sdkmanager и экспортирует env. corpus-раннер: android-ветка компилирует ВСЕГДА (compile-check-тир), run скипается без устройства (`no adb device connected`), nightly-эмулятор дополняет run-тир. **libuv-линковка (#287)**: capability профиля android/ios = libuv → раннер пушит `--async libuv` → в C появляется `#define TSC_SCHEDULER_LIBUV` → компиляция требует libuv-бандл: раннер и бекенды (ndk-clang.ts/ios-sim.ts) резолвят `TSC_LIBUV` через libuvDirsForTriple; НЕТ корня → corpus SKIP (не fail), CLI → ConfigError install-or-env. Раннер собирает argv через ndkClangCompile(…, libuv) — argv обязан включать -I/-L/-luv/-ldl И в раннере, И в бекендах (первая редакция #287 забыла раннер: uv.h not found, поймано локальным прогоном с TSC_LIBUV+TSC_NDK_CLANG на win32). **API floor 24→28 (#287)**: ANDROID_API_LEVEL в shared/src/toolchain.ts — единая точка тройки (cmake.ts брал hardcoded); libuv v1.53 process.c компилирует posix_spawn-вызовы безусловно, bionic объявляет их только с API 28 (собственный CI libuv билдит android-30) — бандл под 24 даёт undefined refs при линковке (uv_loop_init тянет process.o всегда).
- **run()/build() = CLI parity for C defines:** the target profile's `capabilityDefines()` go to `backend.compile()` exactly like `tsclang build` (avr: `TSC_NO_POSIX`, `TSC_NO_STRTOLL`, `TSC_CONSOLE_UART`, `TSC_CONSOLE_BAUD=9600`). AVR e2e достаточно `target: "avr"`: профиль даёт codegen-опции, C-дефайны и выбор бекенда (`backendForTarget("avr")` → avr-gcc + simavr; #309 B1 — устаревший совет «указывайте и compiler: "avr-gcc"» снят, `compiler` остался только сознательным пином). avr-gcc backend adds only toolchain constants (`-mmcu=`, `-Os`, `-DTSC_EMBEDDED`).
- **Backend = success authority:** engine.run() throws RuntimeError only on `success: false`; it no longer second-guesses `exitCode !== 0` — simavr runs end with a timeout kill (normal) while the backend reports success when output was captured.
- **simavr output quirks (verified on WSL, minimal non-TSC firmware):** UART bytes arrive on **stderr**, ANSI-green-wrapped with trailing `..` (simavr's own decoration); load banners on stdout. Backend merges both channels + `normalizeSimavrOut()` strips decorations/banners. simavr flag forms: `-m <mcu>` `-f <freq>` `-uart0:stdio` (NOT `-mcu`).
- **`wsl bash -c <text>` goes through an EXTRA expand pass (corpus runner WSL branch):** `spawn('wsl', ['bash','-c', script])` relays the script through an intermediate shell — `$PWD`/`$(...)`/`$@` in the TEXT are substituted in the relay's context (cwd of the win32 node process) before the real bash parses the residue. Verified: `cd /tmp; echo $PWD` prints the OLD dir, `X=hello; echo $X` prints empty, `$(echo inner-$X)` RUNS in the relay — while `declare -p PWD` inside the same bash shows the CORRECT value (bash itself is fine, the text arrives pre-expanded). Breaks `PATH="$PWD/shims:$PATH"` in input.sh (mock toolchains). Fix in runner.ts: pass the script as `echo '<base64>' | base64 -d | bash` — nothing expandable survives into the relay. Related: a native win32 spawn executes only .exe, so shell-script shims resolve only in a real unix — hence the corpus `needs-unix` marker (file lists required commands; on win32 the whole input.sh reruns inside WSL via the base64 pipe, `command -v` probe skips the case when WSL or the tools are absent; node = WSL's own /usr/bin/node running the win32 CLI through /mnt, tsx unsupported there).
- **e2e self-tests (availability-gated, backends.test.ts):** wasm (`console.log(41+1)` → "42" via emcc+node) and avr (same via WSL avr-gcc+simavr, `target:"avr"`). Gate = `isAvailable()`: skip silently (pass) where the toolchain is absent.
- **emsdk on this machine:** installed at `C:\emsdk` (v5.0.6), `C:\emsdk` + `C:\emsdk\upstream\emscripten` appended to user PATH; shells started before that need `export PATH="/c/emsdk:/c/emsdk/upstream/emscripten:$PATH"`.
- **`platformMatrix.targetBackends`:** honest profile→backend model for all 14 compiler profiles; `backend: null` = no simulator/backend (NES, Genesis, PS2, Spectrum, DOS, ARM — C-fragment compare only). android→`ndk-clang` и ios→`ios-sim` — реальные run-бекенды (#283); android-`targets` стартует только с подключённым adb-устройством (`isAvailable`). `targets` = runnable subset derived from it.
- **dyld platform gating (ios-sim run, #283):** an IOSSIMULATOR-platform macho exec'd from a macOS process is SIGKILLed (no output — looks like a hang/empty stdout). Sim slices share the macOS ISA/ABI on Apple Silicon; only the `LC_BUILD_VERSION` platform tag differs. Run = `vtool -set-build-version macos 13.0 13.0 -replace -output <copy> <artifact>` (ships with Xcode CLT), then spawn the COPY — the artifact stays a true sim slice. Centralized in `buildVtoolHostArgs` (shared/toolchain.ts); used by the ios-sim backend run(), CLI `--emit exec` (ios-sim on darwin) and the run-ios corpus case.
- **Registration ≠ execution:** tests run only at `runSuite()` (раннер — единственная дверь; `printSummary()` удалён #309); expect() inside a callback runs in the execution phase (`EngineState.currentTest` set by runTest — file-snapshot keying relies on it).
- **CLI:** `tsclang test` compiles `*.test.tsc` itself (compileTsc + gcc) — the dead standalone `tsclang-test` bin (packages/test-engine/src/index.ts) is deleted; it judged by exit code and was referenced by nothing
- **File testing:** `file` parameter + `compileTsc()` for recursive imports
- **Known divergence (minor):** corpus runner's avr branch omits `-DTSC_EMBEDDED` while the CLI adds it for hex/flash emit — corpus tests the profile defines only
- **Spec:** `packages/spec/spec/16-tooling/16-compiler.md` §Test Engine API, `packages/test-engine/README.md`
- **Parallelism (#207 P1.4):** deferred by design until the full run exceeds ~10 min (issue #207 порядок); `EngineState` swap (runSuite) already isolates results for workers

---

## 13. Throws on Methods

Methods declare `throws` like functions. `emitMethod` builds `throwsCtx`. `_methodNames` stores `_isThrowsFunc`. Bare-throws detection works for `obj.method()`. Spec: `09-errors/09-errors.md`.

### Result typecheck (#318)

`let r = risky()` (без `?`/`!`) — переменная имеет C-тип `Result_T_E` и метаданные `_resultType/_resultValueType/_resultErrKey/_resultErrTypes` на символе (vardecl пробрасывает их от функции). Правила:

- Member access на Result: `.ok`→bool, `.value`→T, `.error`→E; чужое поле — E415 (`infer.ts`, ветка Member до `length`-fallback)
- Result как значение (binary/unary/template/truthy/console) — E415 через `_guardResultValue` (`types/helpers.ts`); guards стоят в `inferType`+`_effectiveType` (Binary/Unary), `_truthyToC`, `_templateToC`, `consoleCall`. Без них компилятор молча генерил битый C (struct в арифметике, `tsc_Result_*_to_string` которой нет, struct в printf varargs)
- `f()!`/`f()?` имеют тип T, не Result — ветка NonNull/Propagate в `infer.ts`
- `console.*` НЕ делает implicit unwrap (была недокументированная лазейка, убрана); bare call в console-аргументе = E415 как везде
- Guard сначала вызывает `ctx._checkNoBareThrows(node)` — bare-call сохраняет canonical-сообщение «Call to throws function ... requires error handling», а не Result-as-value
- Открытый вопрос: `.value` без проверки `.ok` — UB (неактивный union member), возможный будущий linter warning

Spec: `09-errors/09-errors.md` → «Manual Result handling (assignment)».

---

## 14. Math.saturatingCast/checkedCast

`saturatingCast<T>(x)` — clamp to range. `checkedCast<T>(x)` — return `T | null`. Escape hatch for `no-lossy-cast`. Inline C in `builtin-helpers.ts`. Spec: `14-stdlib/14-stdlib.md` + `13-strict-mode.md`.

---

## 15. Decimal Fixed-Point Types (#180 — COMPLETE)

**All 11 phases implemented.** 128 tests pass. Issue #180 closed.

### Type table

| Type | C storage | Scale | Decimals | Range |
|------|-----------|-------|----------|-------|
| `d8`  | `int8_t`  | 100       | 2 | ±1.27 |
| `d16` | `int16_t` | 100       | 2 | ±327.67 |
| `d32` | `int32_t` | 10000     | 4 | ±214748.3647 |
| `d64` | `int64_t` | 100000000 | 8 | ±92233720368.5 |

### Implemented (all phases)

- **Type registration:** `d8`/`d16`/`d32`/`d64` in `NUMBER_TYPES`, `PRIMITIVE_MAP` (`d8_t`/`d16_t`/`d32_t`/`d64_t`), `_numericTypeInfo` with `kind:'decimal'`. `decimal.ts`: `isDecimal`, `decimalScale`, `decimalDecimals`, `resolveDecimalBase` (alias-aware), `scaleLiteral` (точная конверсия строка→BigInt, без double-промежуточности; round-half-away-from-zero на отброшенных цифрах, hex/octal напрямую через BigInt — старый double-путь терял d64 MAX-литерал `92233720368.54775807` → ложный E101, #322).
- **Literals:** `literalToCTyped` scales float/int literals (`1.5` → `15000`, `3` → `30000`, `0xFF` → `2550000`). `_checkLiteralFitsType` checks scaled value against raw int range (overflow detection). Negative literals via `Unary('-', Literal)`.
- **defaultNumber:** `"d32"` etc. makes `number` resolve to decimal ctype via `_effectiveType` in `infer.ts`.
- **FPU check:** `program.ts` skips float-literal rejection inside decimal-typed `VarDecl` init. Decimal types allowed when `fpu: false`.
- **Arithmetic:** `+`/`-` defined two's-complement wrap через unsigned cast (`(d32_t)((uint32_t)a + (uint32_t)b)` — тот же контракт, что у signed integers; голый signed `+` был бы UB для d32/d64; #322). `*` via `tsc_mul_dXX()` (wider intermediate, round-half-away-from-zero; результат вне диапазона сужается wrap'ом). `/` via `tsc_div_dXX()` + div-by-zero guard. `%` plain integer + div-by-zero guard. safe-math НЕ применяется к decimal (как к float). Mixed decimal+integer → compile error (explicit cast required). Numeric literals in compound assignment (`d32 += 1.5`) bypass widening check — `_expectedType` handles scaling.
- **Compound assignment:** `+=`/`-=` defined wrap (тот же unsigned-cast паттерн). `*=`/`/=`/`%=` use runtime helpers + zero guard.
- **Casts (`as`):** Scale-aware. int→dec: `*scale`, dec→int: `/scale` (truncate toward zero), dec→dec widen: `*(dstScale/srcScale)`, dec→dec narrow: `/(srcScale/dstScale)`, dec↔float: `/scale.0` or `*scale.0`. `_isSafeWidening`: widening (d8→d16→d32→d64) safe, all else unsafe.
- **`no-lossy-cast` strict rule:** Decimal narrowing (d32→d16 etc.), decimal→integer, float→decimal all flagged as lossy. d32/d64→f32 flagged (9+ digits > f32's 7). d8/d16→f32 NOT lossy (matches i8/i16→f32 pattern). d*→f64 never lossy.
- **Formatting:** `console.log`, template literals, `.toString()`, `.toFixed()`, `.toPrecision()`, string concat, `JSON.stringify` all use `tsc_dec_dtoa(v, scale, dp)` / `tsc_dXX_to_string()`.
- **Math functions:** `abs`/`sign`/`min`/`max`/`clamp` preserve decimal (pure integer). Transcendentals (`sqrt`/`sin`/`cos`/etc.) use convert-compute-convert via `double` (FPU required). `floor`/`ceil`/`round`/`trunc` same. `pow`/`hypot`/`atan2` convert both args. `imul`/`clz32` rejected for decimal.
- **`Math.roundCast<T>(x)`:** Round-half-away-from-zero cast for ALL numeric pairs. Float→decimal uses `llround()`. Decimal→integer: `(val ± scale/2) / scale`. Decimal→narrower-decimal: `(val ± ratio/2) / ratio`.
- **`Math.saturatingCast<T>(x)` / `Math.checkedCast<T>(x)`:** All decimal types supported. Cross-scale range check adjusts bounds by scale ratio (`a < MIN*ratio || a > MAX*ratio` for narrowing).
- **`parse()` / `tryParse()`:** Pure integer parser in runtime.h (`_tsc_parse_decimal_raw`, `_tsc_valid_decimal`, `tsc_dXX_parse`, `tsc_dXX_try_parse`). No FPU required. Codegen: d-types in `primitiveMap` (`conversion.ts`) and `primitiveMap2` (`infer.ts`).
- **Runtime:** typedefs, `tsc_mul_dXX`/`tsc_div_dXX` (round-half-away-from-zero), portable 128-bit helpers (`tsc_mulu128`, `tsc_divu128by64`) for d64 without `__int128`. `tsc_dec_dtoa` (generic formatter with AVR/embedded branches). `tsc_dXX_to_string` (String-returning wrappers).
- Key files: `decimal.ts`, `helpers.ts`, `literals.ts`, `infer.ts`, `vardecl.ts`, `program.ts`, `operators.ts`, `assign.ts`, `dispatch.ts`, `console.ts`, `closures.ts`, `builtin-helpers.ts`, `conversion.ts`, `runtime.h`.
- Spec: `03-types/03-decimal-types.md` (227 lines), cross-refs in `03-numbers.md`, `03-null.md`, `13-platform-capabilities.md`, `13-strict-mode.md`.

---

## 16. Diagnostics System (#179 — W001-W012, W014-W017; W013 retired)

**Registry:** `diagnostics.ts` — ~86 codes total (E0xx ownership, E1xx types, E2xx strict, E3xx platform, E4xx runtime+misc, W0xx warnings). `DiagnosticCode = keyof typeof DIAGNOSTICS` (type-safe). API: `ctx.errorCode(code, node?, params?, opts?)`, `ctx.warnCode(code, node?, params?)`, `ctx.panicTag(code, params?)`. `resolveDiagnostic(code, params?, locale?)` for tooling (LSP, CLI explain). i18n-ready (ICU MessageFormat-compatible templates).

**E121–E124 (#208):** emitted by the pre-codegen semantic pass (`semantics.ts`), NOT codegen — see §2. E121 unknown type, E122 undeclared identifier (incl. TDZ), E123 duplicate declaration, E124 literal/annotation kind mismatch. Boundary: fractional-value-in-int (E100), int range (E101), char string length (E102) stay in codegen.

**E125 (#237):** mixed-type equality — `==`/`!=`/`===`/`!==` where operands fall into different scalar categories (number incl. enum/char / boolean / string). Mixed `===`/`!==` → ALWAYS E125 (never coerces; TS2367 analog). Mixed `==`/`!=` → implicit JS Abstract Equality coercion + warning W012 (bool → `?1.0:0.0`, string → `tsc_string_to_number`, everything compared in double), EXCEPT strict rule `no-mixed-eq` (14th in `shared/strict-rules.ts`) and decimal types (d8–d64 never coerce) → E125. Checked in codegen (`operators.ts` `binaryToC`, needs expression `inferType`, same site as E100/E105 — NOT semantics.ts). Same-category operands unaffected (string==string stays `tsc_string_eq`; class==class stays pointer identity).

**E126 (#284, array half):** equality on non-scalar operands — scalar vs Array/class-instance, `Array<T>` vs `Array<U>`, nested arrays, class-element arrays. Same-type `Array<T>` of primitives/string compares by CONTENT (deliberate П3 divergence from TS reference semantics — consistent with our value strings): `_ensureArrayEqFunction` (`codegen/types/helpers.ts`, idempotent via `ctx._emittedHelpers` key `eq_<elemIdent>`) emits static inline `tsc_array_eq_<suffix>` into topLevel (after typedefs) — length check + memcmp for integer POD, element loops for float (IEEE: NaN!=NaN, -0.0==0.0) and `tsc_string_eq`. `tsc_string_to_number` in runtime.h = JS ToNumber (trim JS whitespace, full-parse-or-NaN, `""`→0, `0x` hex via strtol, exact-case `Infinity`; rejects strtod's inf/nan spellings).

**E127 (#284, null half):** null literal in `==`/`!=`/`===`/`!==` with a VALUE-type operand (numbers, bool, String, enum, Array_/Map_/Set_, plain class — structs/values, never null) → hard error; the comparison is constant (`false` for `==`/`===`) and used to emit invalid C (`tsc_string_eq(s, NULL)`, struct `!= NULL`). Legal null-checks: pointers (`T *` incl. Arc/Weak — `w != NULL`), `opt_*` (early `has_value` return), `tsc_unknown` (runtime box), `null == null` (`void *`). Checked in `operators.ts` BEFORE the E126 array branch (so `arr == null` reports E127, not E126). Gotchas found on the way: `inferType(w.upgrade())` misinferred `int32_t` (no weak branch in `_inferMemberCall`) — fixed to `T *` via `sym.derefType`; plain `class Point` instances are struct VALUES (only Arc/Weak/opt are pointers), so `p == null` was invalid C, not a pointer check.

**Runtime panics:** Static panics resolve template at compile time. Dynamic (E409/E411) use `tsc_panic(code, ...)` / `tsc_throw(code, ...)`.

### Warnings W001-W012, W014-W017

| Code | Detection location | Trigger |
|------|--------------------|---------|
| W001 | `dispatch.ts` `_truthyToC` | class/Array/Map/Set always truthy in boolean context |
| W002 | `dispatch.ts` `_truthyToC` | `!expr` where expr is always-truthy type (dead code) |
| W003 | `control-flow.ts` Switch handler | non-exhaustive enum switch (no default) |
| W004 | `control-flow.ts` Native handler | `native` block used |
| W005 | `control-flow.ts` Unsafe handler | `unsafe` block used |
| W006 | `async-emit.ts` `emitAsyncFunc` | direct self-call in async fn body (heap required) |
| W007 | `class.ts` struct field emission | `@struct` padding ≥4 bytes and >20% of struct (no `@packed`) |
| W008 | `assign.ts` + `vardecl.ts` + `call-dispatch.ts` | move from `const` in strict mode (non-strict → E003) |
| W009 | `decorators.ts` `emitMethod` | `mut` method on class where ALL fields are readonly |
| W010 | `concurrency.ts` Mutex.lock | `AsyncMutex.lock()` in async fn (deferred — async codegen loses type info) |
| W011 | `vardecl.ts` typed var decl | `i64`/`u64`/`f64`/`f32` on `bits < 32` platform |
| W012 | `operators.ts` `binaryToC` | mixed-category `==`/`!=` — implicit JS Abstract Equality coercion |
| W014 | `dispatch.ts` `case 'Member'` | `.value`/`.error` on Result box, no `.ok` read in same function (#320) |
| W015 | `program.ts` прескап декораторов | unknown decorator `@name` — не builtin и не объявлен `decorator function`; strict `no-unknown-decorator` → E420 (#233) |
| W016 | `diagnostics.ts` (см. §26) | payload-поле DU прочитано без чтения tag-поля в той же функции |
| W017 | `codegen.ts` `_warnTransientStringStore` (см. §29) | динамическая String в long-lived storage при `allocator: "static"`; strict `no-transient-string` → E421 (#352) |

**W013 — RETIRED (#295 v2c).** Warning «snapshot capture diverges from TS» (#294) удалён вместе с анализом (semantics W013-блок, `DeclEntry.prim`, `arrowStack`, `noteUse/noteWrite`): arrow-замыкания с implicit capture теперь делят ячейку с enclosing-блоком (shared-cell env, см. §18) — наблюдаемое расхождение в этих позициях исчезло. Оставшиеся snapshot-позиции (переменные без аннотации/литерала, `var`-hoisting внутри функций, до #298 s5 — спец-итерируемые for-of) — документированные границы спеки (06-closures D2/D3), НЕ диагностируемые. Код W013 зарезервирован; API `warnings` (`checkSemantics()` возвращает `TscError[]`, `compile.ts` мерджит в оба пути) сохранено для будущих диагностикум. `collectReactiveArrows` (`func-ref-vars.ts`) оставлен — его использует reactive-codegen (не semantics). Тесты warn-* (6 expected.warning) удалены из корпуса; static-продвижение глобалов (`func-ref-vars.ts`) больше не связано с capture-диагностикой.

**W010 note:** Async codegen promotes params to `self->m`, breaking `ctx.lookup()` type resolution. Test deferred — needs investigation of async member-call dispatch.

**W014 (#320):** unchecked Result unwrap — чтение `.value`/`.error` переменной Result, у которой нет ни одного чтения `.ok` в том же теле функции; для top-level — program-wide ambient-набор. Два прохода: (1) `ctx._collectOkReads` — kind-агностичный deep-walk по всем объектным полям (образец — pre-scans в `visitProgram`, ни один вид узла не пропустить), вызывается в `emitFuncBody` (per-function, save/restore — монморфизация тянет функции посреди эмиссии другой) и в `visitProgram` перед Phase B (ambient); (2) хук в `case 'Member'` `dispatch.ts` → `ctx._warnResultUnwrap` (дедуп имя×функция через `_resultUnwrapWarned`, наборы в `_fnOkReads`). Эвристика присутствия, не порядка: любой доступ к `.ok` (прямой, в переменную, в раннем выходе — даже проверка ПОСЛЕ чтения) подавляет предупреждение. Ложных срабатываний ноль, ложные пропуски возможны (level 2 — flow-анализ на `_narrowedVars`, не реализован). Чтение неактивного поля union = UB — контракт в 09-errors.

**W015 (#233):** unknown decorator — имя после `@` не входит в BUILTIN_DECORATORS (`program.ts`: static, readonly, platform, struct, pool, heap, packed, align, isr, stack), не объявлено `decorator function` в файле, либо содержит точку (`@a.b` — всегда unknown: builtin плоские, decorator-function имена без точек). Раньше молча игнорировалось — объявление компилировалось без декоратора. Детект — третий цикл прескапа `visitProgram` (после `_decoratorFns`), обходит ClassDecl (+члены) и FuncDecl, включая `Export`-обёртки; позиция — host-нода (BaseNode extends NodePos — line/col опциональны). Strict-правило `no-unknown-decorator` (15-е в strict-rules.ts) эскалирует в E420 по образцу W012→E125. Смежное (НЕ W015): декоратор перед не-объявлением — SyntaxError парсера «must precede a declaration» (`parser.ts`, ветка после parseDecorators — раньше молча глотался в dummy `0;` ExprStmt).

---

## 17. Platforms as Packages (#260 — ядро готово 2026-11-11)

Платформа = пакет из реестра (`type: "platform"`, секция `platform` манифеста: `profile`/`builds`/`scripts`/`toolchains`). Группа `tsclang platform install|update|search|remove|list` (#279: update сверяет установленные с каталогом через `planPlatformUpdates`, переставляет общим ядром `applyPlatformArchive` — install и update делят один код; не-TTY без `--yes` только печатает; старые каталоги тулчейнов не чистятся); docker-модель имён: `@tsclang/x` → build `x`, script `x:start`; `@user/x` → build `user:x`; `:` → `-` при материализации в путь. Lock-владение: install снапшотит hash каждой дописанной записи; конфликт с ручной записью — не-TTY skip + notice, никогда не перезаписывать; remove чистит свои (hash совпал), правленые не трогает. Тулчейны: `~/.tsclang/platforms/<pl>@<v>/<tc>@<v>/` (.tar.gz, sha256, системный tar). **#282 «голый tsclang = transpile-only»**: PATH-источник только для рукописного пина `builds.<n>.toolchain` (пин с версией матчит `--version` сегментно); дефолт по target и capability профиля (в т.ч. built-in) — isolated-only, кеша нет → `ConfigError: requires a toolchain '<n>' — none is configured` + hints install-or-pin; consent `TSC_TOOLCHAINS=always/never`; системного детекта при установке НЕТ (`detectSystemCommand` удалён); darwin-x64 clang → инструкция Xcode CLT; `set(CMAKE_C_COMPILER ...)` пишется всегда; debug-команда подчиняется тому же контракту (пин из манифеста → PATH, иначе isolated-only, отладчик gdb/lldb из PATH). `loadCatalog` НЕ читает `TSC_REGISTRY` сам — вызывающая сторона передаёт registry (`fetchPlatformArchive` дефолтит `opts.registry ?? process.env.TSC_REGISTRY`).

**Semver-резолв версий (#280)**: каталог несёт опциональную `versions: {"X.Y.Z": {location, minCli?}}` + плоские `version`/`location` = latest (обязательны; versions обязан содержать latest с тем же url — desync = schema error; ключи канонические). `install <name>@<spec>`: exact / `^ ~ >= > <= < *` (maxSatisfying) / bare = latest; `dependencies` хранят ЗАПРОШЕННУЮ спеку (bare пишет `^resolved`, npm-семантика), lock — резолвнутую exact. `update` ходит внутри диапазона из dependencies; exact-спека = пин (notice в stderr, не обновляется); легаси-манифест без спеки → flat latest. `minCli` — фильтр: bare не откатывается (громкий `requires tsclang >= X`), в диапазоне несовместимые тихо пропускаются, неизвестная версия CLI не блокирует. Semver-ядро — в `pm/semver.ts` (semverParseFull/semverCmpFull/semverSatisfies/semverMaxSatisfying; npm-prerelease-правило: prerelease матчит диапазон только при prerelease в компараторе той же тройки; legacy tuple-API semverParse/semverCmp сохранён — потребители registry.ts/config.ts). Резолв — `resolveCatalogVersion(entry, spec, {cliVersion})` → resolved/no-version/cli-too-old (без исключений); `parsePlatformRequest` сплитит по ПОСЛЕДНЕМУ `@` (scope-имена); `cliVersion()` в platform.ts ищет package.json `@tsclang/cli` вверх от import.meta.url. Архив после фетча сверяется: `archive.version !== resolution.version` → version mismatch.

**Реестр v1** — in-repo: `packages/registry/catalog.json` + `archives/*.tspkg`; записи url = `https://raw.githubusercontent.com/tsclang/tsclang/develop/...` (каталог живёт на develop). sha256 считается над utf8-ТЕКСТОМ архива (ASCII-архивы: Buffer-sha == text-sha). Эталоны: `packages/platforms/{desktop,avr,wasm,android,ios}` — тулчейны едут комплектом (#278): `platform.toolchains.<tc>.downloads[<os-arch>]` → бандлы в GitHub-релизах ПРОФИЛЬНЫХ репо `github.com/tsclang/platform-{desktop,avr,wasm,android,ios}/releases/download/<тег>/…` (never upstream-ссылки — sha-контракт). Тег = версия матрицы: `toolchains-v1` = 0.3.0 (gcc/avr-gcc/avrdude/emcc) + android 0.1.1 (ndk-clang@30.0.16248370, полная матрица хостов), `toolchains-v2` = desktop 0.4.0 (#282: clang 23.1.5 — LLVM posix + llvm-mingw win32, без gcc-алиасов; версия LLVM сходится по всем таргетам). Матрица: desktop-clang win32-x64/linux-x64/darwin-arm64 (darwin-x64 → системный clang Xcode CLT: LLVM не публикует x64-macOS-бинари — единственное честное исключение PATH-семантики #282), avr-gcc win32-x64/linux-x64/darwin-arm64 (darwin-x64 → brew-инструкция), avrdude и emcc — все 4 таргета; arm64-avr-тулчейны не имеют апстрим-бинарников → CI профильных репо собирает их из исходников. Профиль `wasm` существует только в пакете (built-in нет — компилятор выбирает runtime_wasm.h по target); android/ios-профили — built-in в компиляторе (#283). **@tsclang/ios 0.1.0 — instruction-mode** (#283): секции `toolchains` нет ВООБЩЕ (валидатор считает её опциональной; если есть — каждая запись требует ≥1 download), бандла не существует: Apple SDK не редистрибутируем, тулчейн = Xcode CLT на macOS (`xcrun --sdk <sdk> clang`); `builds.<n>.sdk` = `iphonesimulator|iphoneos` — валидируется `VALID_BUILD_KEYS` (shared/src/build-keys.ts — единый источник для валидатора конфига И platform-секции валидатора: валидатор не имеет права отвергать ключи, которые сама build-команда читает). **@tsclang/android 0.1.1**: полная матрица `win32-x64` (722МБ) / `linux-x64` (753МБ) / `darwin-arm64` (1617МБ) — posix-бандлы собраны CI репо platform-android; `downloadsAtLeast` пиннит полную матрицу. **0.2.0 (#287)**: оба мобильных пакета несут `toolchains.libuv@1.53.0` → `libuv-1.53.0-mobile.tar.gz` (toolchains-v2, 1.4МБ, sha 2597ad85…): android — все 3 os-arch одной ссылкой, ios — только darwin-arm64 (с 0.2.1 — из собственной репы platform-ios, тег toolchains-v1, байты и sha идентичны); ios-пакет вышел из instruction-mode (прецедент «секция опциональна, но появилась позже»); пресеты `android-async`/`ios-sim-async` (`async: "libuv"` — VALID_BUILD_KEYS += 'async', флаг CLI > пресет). **Готча darwin-бандла NDK (#283)**: dmg-том копируется `cp -RL` — симлинки внутри dmg АБСОЛЮТНЫЕ (bin/clang → точка монтирования → bin/clang-21), после `hdiutil detach` повисли бы; Node `cpSync({dereference:true})` их НЕ разворачивает (проверено на CI) — только BSD `cp -L`. Версии эталонов разошлись с 0.4.0 (#282 ф4): desktop 0.4.0/clang/v2, avr и wasm остаются 0.3.0/v1 (контент не менялся) — reference-platform.test.ts хранит per-platform `version`/`tag`.

**Бандлы тулчейнов (#278, #282)**: сборка `node packages/registry/scripts/build-bundles.mjs [--only <tc>] [--target <os-arch>]` — качает официальные дистрибутивы в `.tsclang-tmp/bundles/src/` (curl-стрим в файл — fetch на 2GB LLVM слишком медленный; fetch остался фолбэком при ENOENT curl; GCS-ошибки детектятся по первым 5 байтам XML), переупаковывает в layout потребления (`bin/` верхним уровнем или плоский корень = сам binDir), кладёт `TSC_BUNDLE_NOTICE.txt` (источник+лицензия), пишет `.tar.gz`+sha256 в `.tsclang-tmp/bundles/out/`. Источники win32: llvm-mingw 20261104 = LLVM 23.1.5 (desktop-clang, self-contained mingw: clang-драйвер тонкий wrapper вокруг `clang-23.exe` — smoke-тест требует распаковки всего bin/, не одного файла), Zak's avr-gcc 16.1.0, avrdude 8.3, emsdk wasm-binaries 7.0.0; posix-таргеты: LLVM/Clang `.tar.xz` (desktop, ассет-лимит 2GB → .tar.xz) и CI-from-source в профильных репо (avr-gcc darwin-arm64: gcc 16.1 + avr-libc 2.2.1 с GitHub-тега `avr-libc-2_2_1-release` — Savannah зеркалит только ≤2.1.0; avrdude darwin: auto-archive `archive/refs/tags/v8.3.tar.gz` + статик — CMAKE_PREFIX_PATH brew-префиксы, самосбор darwin-hidapi в `.a` (brew ship'ит только dylib), фреймворки CoreFoundation/IOKit/Security/-lobjc, otool-гейт самодостаточности `tail -n +2`). Cross-arch упаковка: exec-биты живут в tar-метаданных → виндовый tar их не создаёт, но arm64-раннер пакует оба darwin-таргета. Workflow-гейты (раздельные dispatch-inputs — не пересобирать 2-часовой avr-gcc): desktop `targets` (JSON-массив → matrix fromJSON; job-level `if` НЕ видит matrix), avr `arm64_only`/`avrdude`/`avr_gcc`, android `targets` (win32-бандл собран локально, linux/darwin — CI репо platform-android); libuv — dispatch-input `bundle: ndk-clang|libuv` (job `libuv` на macos-15). **libuv mobile (#287) — первый бандл из исходников**: `buildLibuvMobile()` (только darwin: iOS-слайсам нужен Xcode) качает dist.libuv.org tar.gz + NDK r30 dmg, cmake+Ninja `-DBUILD_SHARED_LIBS=OFF` 5 слайсов: android arm64/x86_64 через NDK toolchain-файл с `ANDROID_PLATFORM=android-28`, ios device/sim-arm64/sim-x86_64 через `CMAKE_SYSTEM_NAME=iOS`+`CODE_SIGNING_ALLOWED:STRING=NO`; layout БЕЗ bin/ — `include/` + `lib/<triple>/libuv.a` (плоский корень = сам binDir, контракт findIsolatedToolchain для бандлов без бинарей); ассет один на все хосты и с 0.2.1 задублирован в ДВЕ репы — platform-android/toolchains-v2 и platform-ios/toolchains-v1 (sha идентичны, обновление = оба тега одновременно). run() в build-bundles.mjs печатает хвост ОБЕИХ потоков при падении — cmake/ninja делят диагностику между stderr/stdout, пустой stderr стоил слепую CI-итерацию. **NDK-бандл (#283)**: источник `dl.google.com/android/repository/android-ndk-r30-{windows.zip,linux.zip,darwin.dmg}`, repack через `subRoot: 'toolchains/llvm/prebuilt/<host-tag>'` — РАЗРЕШАЕТСЯ ПОСЛЕ `unwrapSingleRoot` (единственный корневой каталог архива уже снят; для dmg это значит subRoot БЕЗ имени каталога NDK — первый darwin-бандл упал на угаданном `AndroidNDKr30.universal/...`); darwin-дистрибутив — .dmg (hdiutil attach/detach, только darwin-хост), хост-тег у него исторический `darwin-x86_64` (universal-бинарь); **zip ≠ tar**: GNU tar на linux zip НЕ читает (win32/macos tar — bsdtar, читают) → `extractArchive` шлёт .zip на linux в `unzip`. Именован `ndk-clang`, не `clang`: `findIsolatedToolchain` ищет бандлы глобально по платформам — «новейший clang» не должен выбирать между desktop-LLVM и NDK. Изолированный бандл после репака требует явный `--sysroot` (драйвер сам его не найдёт); PATH-пиннедый `ndk-clang` находит сам. **emcc-бандл композитный**: голый wasm-binaries несамодостаточен — python-3.13.3 + node-22.16.0 из emsdk deps-бакета сложены в `bin/`, `.emscripten` relocatable (пути через `__file__` — config.py делает `exec(config_text, {'__file__': …})`), `bin/emcc.exe` (копия pylauncher) + shim `bin/emcc.py` (runpy на настоящий `emcc.py` — его `from tools import …` относительные, копировать нельзя). Обновление версии тулчейна = новый тег релиза (`toolchains-v3`, …) + правка манифестов + republish `.tspkg`; после фиксации sha в манифестах ассеты релиза НЕ перезаливать (NOTICE содержит build-timestamp → sha недетерминирован между CI-ранами). e2e-гейт: `TSC_E2E_BUNDLES=desktop|avr|wasm|android|all` (bundle-e2e.test.ts — качает по реальным URL из манифестов, свежий TSC_HOME, TSC_TOOLCHAINS=always; desktop-кейс ожидает `hello isolated clang` @0.4.0; android-кейс проверяет ELF-заголовок артефакта: magic + ET_DYN(PIE) + EM_AARCH64, гейт по osArch хоста).

**Визард первого запуска** (#274): `maybeRunWizard()` в `async main()` ДО диспетчера (после --version/help). Гейты: `TSC_WIZARD=off/0`; TTY = `opts.tty ?? TSC_WIZARD_INTERACTIVE==='1' ?? stdin.isTTY`; нет `~/.tsclang`. Маркер `wizard.json` пишется ДО установок (любой исход). Машинная установка: `fetchPlatformArchive` + `installToolchains` (экспортированы из `cli/commands/platform.ts`) — манифест проекта не трогается.

**Corpus-маркеры runner'а**: `needs-unix` (win32 → WSL), `needs-tools` (probe `command -v` каждой команды → `skip` с reason; для реальных avr-gcc/emcc/zcc — чужие тулчейны не мокаем). Corpus `13-build/platform`: install-* (фикстуры каталога+архива в каталоге кейса, ноль сети), build-avr-hex/build-wasm (needs-tools), runtime-header (рукописный профиль-пакет + grep include). Corpus-скрипты под MSYS2 bash: спавны node абсолютные, `tsclang`/`node` подставляет runner (regex `(?<!@)\btsclang\b` — scoped-имена не трогает).

**Ключевые файлы:** `cli/wizard.ts` (wizardDue/runWizard), `cli/commands/platform.ts` (fetchPlatformArchive/installToolchains/applyPlatformArchive — общее ядро install+update, scanInstalledPlatforms, cliVersion/dependencySpec), `pm/platform-registry.ts` (parseCatalog/loadCatalog/resolveCatalogVersion/parsePlatformRequest/planPlatformUpdates), `pm/semver.ts` (full-semver ядро + legacy tuple-API), `pm/platform-install.ts` (fetchPackageArchive: http(s) fetch+timeout / file:// / plain path; sha utf8), `pm/toolchains.ts` (decideToolchain, findIsolatedToolchain, compareVersions, resolveProfileExtras — WINDOWS_ABS_PATH `/^[A-Za-z]:[\\/]/` + UNC `\\`: posix `isAbsolute` НЕ узнаёт виндовые пути, сквозной passthrough нужен для П1), `cli/profile-loader.ts` (tsc_packages > built-in > локальный файл .d.tsc/.json), тесты `tests/test/spec/13-build/platform/` (274: каталог+semver юниты, install/update/search/remove/list, e2e версий #280; в т.ч. сетевые-ошибки и bundled-tools #278; reference android/ios + bundle-e2e android #283; bundle-e2e за `TSC_E2E_BUNDLES`).

**Gotchas:** pnpm-workspace видит только `packages/*` — `packages/platforms/<name>` НЕ отдельный workspace-пакет (исходник для публикации, не dependency). Дебаг CLI в MSYS2 — абсолютные пути (`toMsysPath`); прямые gcc-спавны вне login-bash молча умирают (см. §9). `buildCfg.emit` перекрывает CLI emit только когда CLI emit = дефолтный 'c' → явный `--emit flash` поверх пресета hex работает. **process.exit после fetch** (#278): жёсткий exit впритык к undici keep-alive teardown роняет win32-ассерт `!(handle->flags & UV_HANDLE_CLOSING)` (код 0xC0000409; bash показывает 127) — async-обработчики CLI ставят `process.exitCode` и return; сетевые fetch — только через `fetchWithTimeout` (pm/net.ts: свой таймер с clearTimeout + cancel body на !ok). **bash-cwd**: harness персистит cwd между Bash-вызовами; если персистящий cwd удалён (напр. скриптом `rmSync` staging) — ВСЕ последующие Bash-зовы падают `spawn bash.exe ENOENT` навсегда. Всегда начинать команду с `cd /c/dev/fwmakc/tsclang &&`, никогда не оставлять cwd внутри удаляемых каталогов (восстановление — Write файла в удалённый путь). llvm-mingw (desktop-бандл clang) самодостаточен (чистый PATH ок; clang.exe — wrapper вокруг clang-23.exe, smoke требует полного bin/), msys2-gcc — только login-bash. Тестовые кэтчи ошибок проверять по message, не голым `catch {}` — ReferenceError маскируется под ожидаемую ошибку. **PATH-scrub для детерминированных «инструмент отсутствует»-кейсов** (#283): CI-образы несут реальные тулзы в /usr/bin (avrdude), а node может жить рядом — «просто убрать из PATH пару каталогов» недетерминировано. Паттерн: shim-каталог в кейсе + `ln -sf "$(command -v node)" shims/node` + `PATH="$PWD/shims"` (только!). Моки-инструменты — `printf '#!/bin/sh\n...' > shims/tool` + chmod +x. **Чужая сессия в worktree**: параллельные сессии правят book/spec в том же worktree — перед `git add` сверять diff каждого файла, чужие правки (напр. 13-build.md «native `...` блоки») не стадить. **engine expect — только строковые матчеры**: toBe/toContain/toMatch/toBeTruthy/toBeNull/toBeCloseTo; toEqual НЕТ — `toBe` сравнивает `String(actual)===String(expected)` (числа/null ок), структуры сверять поэлементно или через `join(",")`.
---

## 18. Ordering & Closures v2 — hoisting + shared-cell env (#295 — COMPLETE)

**Модель (3 коммита):** v2a `ec2e99f7` (top-level hoisting: pre-scan деклараций + ленивый C-эмисс), v2b `1691ae37` (вложенные именованные `function` → shared-cell env), v2c-1 `f30f803c` (стрелки → shared cells + W013 retire), v2c-2 `5cf94443` (per-iteration loop cells).

**Block pre-scan (`codegen/misc/nested-fns.ts`, `preScanNestedFns`)** — сердце модели. На каждом Block, кроме top level (там — promotion #298 s1–s2) и с #298 s4 — ВКЛЮЧАЯ тела замыканий (hoistClosure-путь, `_buildingClosureBody`-guard снят; env-иерархия — §19): (1) direct-child `FuncDecl`'ы → hoisted `tsc_closure`-binding'и + один env на блок; (2) `_collectArrowCaptures` сканирует subtree на arrow/FuncExpr без explicit capture list (binding-aware `_collectFreeNames`, останавливается на FuncDecl-поддеревьях). Ячейки: same-block локали (typeAnn или Literal-init) + параметры enclosing-функции (`ctx._fnBodyParamsForCells` — только для body-блока функции) + loop-binding'и (v2c-2, ниже), всё cellable (`_CELLABLE` = int/float/bool/char/size_t + String; class/array — pointer-capture, уже TS-true). Остальное молча пропускается (arrow работали до v2c — новых ошибок нет), кроме nested fn в теле замыкания → E020.

**Env-механика:** env = `_nested_<N>_env {tsc_env_hdr; T cell1; ...}`, аллокация `ctx._envAlloc()` (пул на static/AVR — П1) на scope-entry, `ctx.define(name, {_closureEnvVar, _cellVar})` ДО statement'ов — блок читает/пишет `env->x` напрямую. Arrow env — `{hdr; _nested_N_env *_outer;}`: `tsc_env_retain(env)` при создании, destroy fn стрелки делает `tsc_env_release(env->_outer)`; чтение/запись в теле — `env->_outer->x` (маркер `_outerCell` в `expr/dispatch.ts` + assign-путь). Nested fn принимают env первым параметром напрямую (env-forwarding конвенция #290). Тела nested fn строятся DEFERRED (после cleanup-кадров блока) — sibling/само-рекурсия через реконструкцию binding'ов + forward-прототипы.

**Готча cleanup-изоляции (важно!):** тела closure/lambda строятся СИНХРОННО среди statement'ов блока — Return внутри тела смывал бы ЧУЖОЙ `_blockCleanupStack` (крал release block env → use-after-free). `hoistClosure`/`hoistArrow` заменяют стек на свежий `[{list:[],set:new Set()}]` + гасят `_loopBodyCleanups`, восстанавливают в finally.

**Per-iteration loop cells (v2c-2):** `for (let i...)`/`for-of` визитор сканирует body на захват loop-binding'ов → `ctx._pendingLoopCells: Map<name,{ctype,copyOut}>` перед visitStmtOrBlock(body); preScan тела ПОТРЕБЛЯЕТ (безусловно — не протекает). Эмиссия: env аллоцируется ВНУТРИ цикла (свежий на итерацию), copy-in `env->i = i` на входе (fromParam-механика), copy-out регистрируется ПОСЛЕ release-cleanup → LIFO-эмиссия ставит его ДО release; break/continue получают copy-out бесплатно (loop-cleanup механика). For: copy-out да (мутации тела доходят до header update/test через C-local); for-of: нет (binding умирает с итерацией). `var`-loop — одно binding, ячеек нет. Escaping-стрелки удерживают свою итерацию (retain `_outer`) → 0,1/10,20 — TS-семантика.

**Snapshot-границы (итог #298 s0–s6, 06-closures D2/D3 — таблица режимов):** верхний уровень = прямая ссылка на продвинутый static global (s1–s2, больше НЕ snapshot); «внешний блок» и «тело замыкания» сняты (s4 — env-иерархия, §19); спец-итерируемые for-of сняты (s5 — per-iteration cells, §19); явные Ref/Mut-захваты примитивов = error[E128] (s6, #292). Остаточные snapshot-кейсы: переменные без аннотации/литерала, `var`-циклы внутри функций (не hoist'ится, ведёт себя как let), `var`-цикл top-level с невыводимым типом. Инвариант верхнего уровня (module scope: static storage, единственный владелец — программа, финальный release при выходе из main) — раздел в 04-borrow.md (#298 s7).

**W013 удалён** (см. §16); `collectReactiveArrows` в `func-ref-vars.ts` оставлен для reactive-codegen. Попутно починено в v2c-1: двойной вызов call-result closure callee (`makeAdder(7)()` → `tsc_closure _clo_N` temp + `_pushPostStmtCleanup` release в конце ExprStmt).

**Ключевые файлы:** `codegen/misc/nested-fns.ts` (preScan + `_CELLABLE` + `_collectArrowCaptures`), `codegen/misc/closures.ts` (hoistClosure: `_outer`, cleanup-изоляция), `codegen/misc/new-expr.ts` (hoistArrow: cleanup-изоляция), `codegen/expr/dispatch.ts` (`_outerCell` read), `codegen/stmt/control-flow.ts` (For/ForOf `_pendingLoopCells`), `codegen.ts` (`_activeEnv`/`_fnBodyParamsForCells`/`_buildingClosureBody`/`_pendingLoopCells`, visitBlock save/restore `_activeEnv`). Тесты: `06-functions/closures/shared-cell-*` (7) + `06-functions/nested-fn/` (13).

**Открытые bug-issues сессии:** #296 (C-keyword идентификаторы — `const double = 3` даёт невалидный C), #297 (CLI вызывает `_tsc_main()` дважды при явном top-level `main()`-вызове).

---

## 19. #298 — TS-семантика замыканий: глобальная ячейка + env-иерархия (эпик; s0–s7 ALL DONE — эпик закрыт)

**s0–s3 (b21d3e69, #301+#302 закрыты):** top-level переменная, читаемая любым замыканием (тело функции, стрелка в любой позиции, метод класса, reactive-callback, library mode, `@static`), продвигается в `static` global — все читатели ссылаются напрямую, без snapshot-копии. Маркер `_promotedGlobal` на символе; tentative forward-объявление в `fwdDecls` (секция между typedefs и lambdas — тела замыканий компилируются раньше topLevel). `var`-циклы top-level → продвижение binding'а (единая ячейка, TS hoisting); `for (let…)`/for-of top-level → per-iteration cells. Signal-переменные не продвигаются (reactive env держит по указателю). Готча: split-init — C-statics требуют константных инициализаторов, Call-инициатор становится zero-init decl + runtime-присваивание на исходной позиции (#295 v2a `_deferredStaticInits`). Гейт неконстантности (#352 → #365, top-level/dispatch.ts): `_hasCallNode` + `_isHeapStringInit` + `_isNewRuntimeInit` (`new` runtime-API; юзер-класс с ctor/throws/runtime-дефолтом полей; Atomic/Error с не-литеральным аргументом; НЕ split: Readonly-распаковка рекурсивно, Channel при allocator:"static" — BSS #330, pool → E415; @heap-класс → split с temp-последовательностью (#368: `_deferredStaticInits` — `Map<Stmt, string[]>`, fwd-парсер `_fwdNeeded` понимает pointer-декларатор `X *n`). Три готчи #365: (а) гейт работает в Phase A.0 — ДО регистрации классов (Phase A) и функций (Phase B), вывод типа zero-decl без typeAnn через `_inferNoPull` (pending AST returnType), не inferType(Call) — последний дергает tryPullPendingFunc и эмитит тело в пустой реестр + ломает порядок C; (б) `.send/.get/.load` у split-переменной резолвятся ТОЛЬКО по символ-флагам — vardecl define при `!init` проставляет `_isChannel`/`_isSignal`/`_isAtomic` по ctype-префиксу; (в) braced-list присваивание требует compound literal `(T){...}` — включая tsc_signal_create_* (макросы-брейсед-литералы), а Signal-typedef должен эмититься безусловно-идемпотентно (`ensureSignalCType` — `_stdReactiveImported` в Phase A.0 ещё false).

**s4 (#303) — env-иерархия:** граница «тело замыкания» для pre-scan снята. Модель: `ActiveEnv {typeName, localName, parent, fields}` — цепочка от env-параметра текущей C-функции (`ctx._envParamType`: тело замыкания/nested-fn; lambda `void *_env` → null) через блочные env. Блок с ячейками эмитит env-структуру с полем `<parent> *_outer`, init `._outer = <parent>`, `tsc_env_retain(parent)` при аллокации, парный `tsc_env_release(env->_outer)` в destroy fn — escaping-замыкание удерживает ВСЮ цепочку (ARC). Если у блока есть родительский env, его локалка-указатель переименовывается в `_blk_env<N>` (затеняет `env`-параметр fn или родительскую блок-локалку). Символы несут `_closureEnvLocal` (имя C-указателя: `env`/`_blk_envN`) и `_cellPath` (хопы `_outer`/`_outer->_outer` от env-параметра fn до env с ячейкой); `expr/dispatch.ts` читает `_closureEnvVar` → `<local>->x`, `_outerCell` → `env->_outer…->x`; `vardecl`-инициализация ячейки тоже через `_closureEnvLocal` (не хардкод `env->`). Скопированные поля стрелки помечаются `_cellVar: true` — для стрелок глубже это уже клетки. FuncDecl в теле замыкания — остаётся E020 (документированная граница; s4 = только стрелки).

**Готчи s4 (каждая стоила сегфолт/C-ошибки):**
1. **`#define` array-макросы — только `ctx.addFwd`** (push/free/create): через addTop они попадают в topLevel ПОСЛЕ lambdas — use-before-define (`implicit declaration of 'tsc_array_push_…'`). fwd-pruner (`codegen.ts` `_fwdNeeded`) держит не-матчащие static-var-pattern строки всегда — макросы выживают.
2. **C-`const` запрещён на коллекциях** (`_isInteriorMutableCollection` в `misc/emit-helpers.ts`: `Array_/Map_/TscMap_/TscSet_/Set_`): TS `const` = константная привязка, содержимое мутируемо; `static const Array_…` попадает в .rodata → `push` сегфолт. Применяется в suppressConst (vardecl) И в else-ветке промоушена fwd-декларации.
3. **push lvalue-замыкания в массив = копия struct → массив co-owns env**: `elemC = (tsc_env_retain(elemC.env), elemC)` для `tsc_closure`-элементов (free-макрос массива делает release по элементам) — иначе scope-exit релиз локала оставляет висячую копию.

**Тесты s4:** 9 кейсов `06-functions/closures/`: nested-arrow-shared-cell, outer-block-shared-cell, deep-nesting-chain, nested-blocks-two-envs, named-fn-body-arrow-cell, closure-body-{let-loop-mutate,early-return-escape,string-cell,forof-cell}. Регресс после снятия const + переноса макросов: 148 expected.c перегенерированы (все флипы — `[c-compare]`, stdout неизменен; аудит: `+`/`-` строки совпадают после нормализации const, дельта — только пустые строки от переноса). Итог: 2108 green / 8 skipped (pre-existing env/avr).

**s5 (#304) — спец-итерируемые for-of = per-iteration cells:** все 8 спец-путей ForOf в `codegen/stmt/control-flow.ts` (map.entries [k,v], codePoints uint32, graphemes String, urlParams String k/v, set elem, arr.entries int32+elem, set.entries, map [k,v]) вызывают хелпер `_markIterCells(names)` — как generic-массивы: имя должно быть захвачено body-стрелкой (`_collectArrowCaptures`) И cellable-типом; ставит `ctx._pendingLoopCells` c `copyOut:false` → preScanNestedFns делает per-iteration env (copy-in на входе итерации, без copy-out). Состояние итератора (`_iter_N`, `_p_N`) ячейкой не становится. Попутно 4 путям (map.entries/codePoints/graphemes/urlParams) добавлена loop-cleanup механика (`_pushLoopCleanups`/`_loopDepth++`/`_emitLoopBodyCleanups`/`_popLoopCleanups`) — parity для break/continue.

**П6-фикши s5 (найдены urlParams-пробой, 0xC0000374 heap corruption):**
1. **String fromParam copy-in — retain** (`nested-fns.ts`): `env->x = x;` + `tsc_string_retain(env->x);` для String-ячеек из borrow-биндингов (параметр fn, биндинг итерации). Раньше destroy делал release на чужую ссылку → over-release heap-строк (rodata-literal'ы — no-op, потому и проходило). Один expected.c-флип (closure-assign-type — та самая строка).
2. **url.h → ARC-контракт строк**: `_tsc_strdup_s` маллочит буфер и передаёт в `_tsc_str_make` (ARC-вариант «усыновляет» буфер вызывающего + вешает refcount; embedded/pool-вариант копирует в пул — НЕ передавать туда владение!); все raw `free(x.data)` в `tsc_url_free`/`tsc_search_params_free`/`params_set`/`params_delete` → `tsc_string_release(x)`; `url_search`/`parse_relative`/`encode*`/`decode` возвращают `_tsc_str_make(buf, len, len+1)` (усыновление buf, БЕЗ free). До фикса url-строки были «legacy» (`_refcount=NULL`, `capacity>0`) — первый ARC-release их фришил + raw free в url_free = double free.
3. **msys2-bash готча диагностики:** heap corruption (0xC0000374) в msys2 bash выглядит как МОЛЧАЛИВЫЙ exit 127 (без «Segmentation fault») — проверять через `cmd //v:on //c "x.exe & echo !ERRORLEVEL!"` (обычный `%ERRORLEVEL%` раскрывается до выполнения). Segfault отличается: 139 + сообщение.

**Тесты s5:** 5 кейсов — `05-control-flow/for-of/{set,map-entries,string-codepoints}-arrow-per-iteration` (мутация ПОСЛЕ захвата — дискриминатор snapshot vs cell: 101 102 103 / 101 102 a b / 1097 1216 1098), `14-stdlib/url/urlparams-arrow-per-iteration` (a! b!), `06-functions/closures/param-string-cell-heap-arg` (aaaabbbb!). Дискриминатор обязателен: snapshot-при-создании ≡ per-iteration-value, когда замыкание создаётся раз в итерацию без последующей мутации. Регресс: 2113 green / 7 skipped / 0 failed.

**s6 (#292) — запрет Ref/Mut на самостоятельных примитивах (error[E128]):** позиционно-зависимая проверка в семантическом проходе (`semantics.ts` `rejectPrimitiveBorrow`, вызывает `error('E128')`), НЕ в resolveType — легальный `const r: Ref<i32> = arr[0]` резолвится так же, запрет живёт только на позициях, где целью заёма является сам примитивный биндинг: (1) параметры — `declareParams` (общий choke point FuncDecl/Arrow/FuncExpr/методов), безусловно; (2) локальные — VarDecl-кейс ТОЛЬКО при `init.kind === 'Ident'` (`= arr[0]`/`= obj.field` — заём слота, легальны); (3) явные захваты — Arrow-кейс `e.captures` (CaptureInfo `{name, typeAnn}`, раньше семантика их не обходила вовсе). Deny-set `PRIM_BORROW_DENY` шире E106-COPY_ONLY: + `d8`–`d64`, `bigint`, `number` (критерий «копируемый скаляр», а не «бессмысленность под Arc»); `Ref<string>` НЕ включён (резолвится в копию String); return-типы НЕ проверяются (`function first(arr: Mut<i32[]>): Mut<i32>` — легальный заём слота, замок err-return-mut-index). Синтаксис захвата требует явных скобок параметров: `[a: Ref<number>](): number => …` — `]: () =>` не парсится. Диагностика E128 в `diagnostics.ts` сразу после E127.

**Тесты s6:** +10 кейсов `04-ownership/ownership/`: 9 err-* (матрица {параметр, локальная-Ident, захват} × {Ref, Mut} × {number, i32, f64, boolean, char, d32}) + позитив-замок `ref-slot-from-array-index` (`Ref<i32> = arr[0]` → печатает 1). Замки-незатронутости: mut-closure-direct-call-release (`[c: Mut<Counter>]`), err-return-mut-index (`Mut<i32>` return). 2 expected.error перевернуты: `06-functions/closures/err-escaping-{mut,ref}` ждали кодgen-E020 на захват `[x: Mut<i32>]`/`[count: Mut<i32>]` — E128 из semantics приходит раньше и точнее (сам заём примитива запрещён); E020 остаётся покрыт err-capture-move-use (захват без типа). Регресс: 2123 green / 8 skipped / 0 failed.

**s7 (#305) — финализация документации:** 06-closures.md D2 → «Таблица режимов захвата» (3 режима: прямая ссылка / shared cell / per-iteration cell; остаточные snapshot-кейсы перечислены), «Остающиеся отличия» — единственная явная группа = explicit capture list (E128); §6.1 escaping-пример переведён на сложный тип (E020), примитив — E128 раньше; §9 +строка err-escaping. 04-borrow.md: Правило 5 переписано (env = ARC-значение, «escaping = UB» снято — закрывает #293), сводная таблица («Отложенный callback — разрешён, env ARC»), новый раздел «Верхний уровень = module scope» (static storage, единственный владелец — программа, читатели — прямая ссылка, финальный release при выходе из main, потоки — E021/Atomic). Книга (серия 16 ещё не написана, актуализированы планы): PLAN.md 16.1 и TOC.md 16.1.3/16.1.5/16.2.4/16.8.2 — снят «снапшот/тихое расхождение», E128-формулировки. Внешний файл `number от и до.md` (за пределами проекта) не трогался — правки только по явному подтверждению владельца. Spec status-маркеры #205: изменённые файлы остаются unverified (полная сверка — последовательный журнал #205, вне скоупа; добавленные примеры покрыты корпусом).

**Остаток эпика:** нет — s0–s7 завершены, эпик #298 закрыт (#292, #293, #301–#305 закрыты). Известное отклонение вне эпика: `var`-циклы внутри функций не hoist'ятся в scope функции (ведёт себя как `let`). Отдельные findings из этого эпика: `\uXXXX`-escape — ПОЧИНЕНО в #307 (см. §20); standalone `URLSearchParams` (не `u.searchParams`) в for-of падает в generic-путь с невалидным C (5 ошибок gcc) — #308, отложено пользователем до работ над std/url.

---

## 20. #307 — JS-эскейпы строковых литералов в лексере (COMPLETE)

**Проблема:** лексер не декодировал эскейпы (`"\u0430"` оставался literal backslash-u-0-4-3-0), C-компилятор интерпретировал их по своим правилам → невалидный C или неверные байты в рантайме (`"\u0430".length` = 7 вместо 2).

**Дизайн (Variant A):** лексер декодирует ВСЕ JS-эскейпы в `token.value` (единый источник истины), кодоген повторно кодирует в C через общий `escapeCString`; токен/AST дополнительно несут `raw` (вербатим исходный текст) — только для native-блоков, куда C попадает буква-в-букву.

- `lexer.ts` `decodeEscape()` — JS-семантика: мнемоники n/t/r/b/f/v; `\0` NUL (цифра следом → octal-ошибка); `\xNN` ровно 2 hex; `\uXXXX` ровно 4; `\u{1-6 hex}` ≤0x10FFFF; суррогатные пары `\uD8xx\uDCxx` комбинируются (lookahead с save/restore i/line/col); line continuation `\`+`\n` / `\`+`\r\n` → пусто; unknown-эскейп (`\q`) — backslash отбрасывается, как в JS (ИЗМЕНИЛО старее поведение: `"\a"` был C-bell 0x07, теперь 'a'). Lone-суррогаты (`\ud83d` без пары и `\u{D800}`) — ОТКАЗ: строка = UTF-8 байты, lone-суррогат непредставим (задокументированное отклонение от JS). 5 сообщений об ошибках через `err()` (без E-кода): `Invalid Unicode escape sequence`, `Invalid hexadecimal escape sequence`, `Octal escape sequences are not allowed`, `Lone surrogate escape is not allowed`, `Unicode codepoint out of range`.
- `escapeCString(s)` (`codegen/expr/literals.ts`, экспорт): `\`→`\\`, `"`→`\"`, \n\t\r\b\f\v→C-мнемоники, прочие <0x20/0x7f → `\xNN` (NUL через `\x00`, не `\0` — C-октал жадный) с hex-lookahead: следующий hex-символ тоже форс-эскейпится (`\x01`+`a` → `\x01\x61`, иначе C съест `\x01a` как 0x01a). Byte-faithful: `escapeCString(decode(x))` воспроизводит старые C-байты для всех прежних допустимых форм.
- Эскейп-сайты кодогена (9): `literalToC` (строки), `_charLiteralToSTR_LIT`, `closures.ts` (no-subs STR_LIT + pieces + `%%`-формат), `match.ts` (паттерны + дискриминатор), `func.ts` (string-enum таблица), `method-dispatch.ts` (hash-ключи), `call-dispatch.ts` `_toRawArg` (printf-семейство libc-вариадик: формат = сырой C-формат, иначе реальный `\n` ломал 13-build printf-basic).
- **Native-блоки — исключение:** `native "..."` / native-template str-части несут `raw`, control-flow.ts откусывает ТОЛЬКО `\"` и `\\` (`.replace(/\\(["\\])/g, '$1')`), остальные эскейпы (\n, \t, \u…) принадлежат C-компилятору — это C-код, не TSClang-строка. Поэтому `Token.raw` (lexer + `ast/token.ts`) и `NativeTemplatePart.raw` (`ast.ts`); parser: `sTok.raw ?? sTok.value`.
- `String.length` = UTF-8 байты (STR_LIT sizeof-1): `"\u0430".length`=2, `"\u{1F600}".length`=4.
- Тесты: +20 кейсов `08-collections/strings/{escape-×13, err-escape-×7}` (суррогатные пары, braces-форма, hex, классика-замок, JS unknown-семантика, line continuation, шаблоны с/без выражений, char-литералы, string-enum, emoji-паттерн match; 7 ошибок). 3 старых regex-входа исправлены на TS-корректный двойной бэкслеш (14-stdlib string-match/regex-match/regex-test: `"(\\w+)"`, зависели от старого C-прохода одиночного `\w` — по П2/П6 новое поведение верно).
- Спека: 03-types/03-strings.md (раздел «Escape-последовательности (#307)»), 12-modules/12-modules.md (native = C-семантика эскейпов). CORPUS.md — раздел со всеми 20 кейсами.

**Готча окружения (критично):** Git Bash этой машины схлопывает `\\`→`\` в heredoc ДАЖЕ с закавыченным 'EOF'; printf интерпретирует `\u`. НИКОГДА не писать бэкслеш-содержимое через bash heredoc/printf — только Write/Edit тулами или python c `chr(92)`.

---

## 21. #323–#329 — I/O на потоках, фазы 1–6 (PLAN-IO.md)

**Архитектура (PLAN-IO.md, 12 глав):** L0 байтовые потоки (`Writer`/`Reader` vtable) → L1 форматирование (tsc_dtoa/tsc_dec_dtoa) → L2 фасады (`console.*` → `tsc_out_*` → глобальный `Writer*`). Инвариант фазы 2: stdout/stderr байт-в-байт как у старого printf.

**Фаза 1 (#324, fa9d4977):** `runtime.h` — семейство `tsc_out_{str,mem,string,ch,bool,i32,u32,i64,u64,f64,dec}` + зеркальные `tsc_err_*`, глобальные `tsc_console_out/err` (`Writer*`), `tsc_console_bind(_err)(w)` (NULL = дефолт); desktop lazy-init stdout/stderr, AVR — UART-константный, wasm `runtime_wasm.h` — env.log. stdlib-registry: `TSC_WRITER_DEFINED` guard. Смоук: `packages/tests/test/runtime-smoke.ts` (276/38 байт, bind).

**Фаза 2 (#325):** `calls/console.ts` полностью переписан на pieces-модель: `Piece = {lit}|{call}`, мерж соседних литералов; пробел-сепараторы `console.log(a,b)` вливаются в литералы, между двумя не-литералами — `tsc_out_ch(' ')`; финальный `\n` — в последний литерал либо отдельный `tsc_out_ch('\n')`. Контракт consoleCall: N-1 кусков → `lines`, последний → return. `%` больше НЕ экранируется (printf ушёл). `void *` (Map/Set бокс малых значений в слоте) → `tsc_out_i32((int32_t)(uintptr_t)v)` — семантика старого variadic-printf сохранена. Декораторы (@log и др.) идут через тот же кодген → `tsc_out_str("before\n")`.

- **Целочисленный роутинг литералов (#379):** ветка `isBareLiteralNumber` выбирает форматтер по ЗНАЧЕНИЮ (i32 → `tsc_out_i32(42)`, до u32 → `tsc_out_u32(Nu)`, шире/`-0` → f64), НЕ по defaultNumber — print-позиция не объявление переменной, `console.log(2147483647)` на i16-профиле легален (нет E101). Profile-independent: тот же C на всех таргетах (portable-C инвариант), на `fpu:false` software-float больше не попадает в бинарник. ГОТЧА: тип голого десятичного литерала в infer = `double` (спец-ветка существовала именно поэтому; `let x = 42` применяет defaultNumber в контексте объявления, печать — нет). `-0`: `tsc_dtoa` печатает "-0" (JS console), но `tsc_format_double`/`tsc_f64_to_string` — "0" (JS `String(-0)`): знак нуля живёт в dtoa, не в общем форматтере (runtime.h + runtime_wasm.h).

- **Печать по ширине типа на bits<32 (#380):** нетривиальные выражения с ctype `int8_t|int16_t` → `tsc_out_i16(expr)`, `uint8_t|uint16_t` → `tsc_out_u16(expr)` (без каста — параметр того же типа) на профилях `bits<32`; desktop (bits≥32) сохраняет `i32((int32_t))`/`u32((unsigned))` — регресс-контроль, что сужение не расползлось. Роутинг в 5 местах console.ts: прямые ветки ctype, ptr-разыменование (derefType), `size_t` (по `_cap('usize')`: 'u16' → u16), opt-Array-index (valCall), общий opt-путь. Форматтеры `_tsc_fmt_i16/_u16` (ручные, без printf; INT16_MIN через `-(v+1)+1` как у 32-битных) + `tsc_out/err_i16/u16` — семейство 12 штук, форматтеры делятся по РАЗРЯДНОСТИ, не по типу (i8+i16 делят `_tsc_fmt_i16`). Инвариант байт-в-байт с 32-битными на общем диапазоне закреплён в runtime-smoke (diag: exit 3). Верификация без железа: stdout-инвариант + статическая эмиссия (16-битный div/mod вместо 32-битного софт-деления — цель изменения размера/скорости на avr/nes/spectrum). Retro-runtime'ы инклюдят общий runtime.h — форматтеры добавлены один раз; wasm-зеркало в snprintf-стиле.

- **no-lossy-cast: программная проверка вместо таблицы пар (#381):** точечная LOSSY-таблица в `expr/dispatch.ts` пропускала float→узкие int (`300 as u8` компилировалось молча — srcType литерала в as-контексте = `double` на desktop / defaultNumber на embedded) и часть int-сужений (u32→u8/u16, u64→u8/16/32). Заменено на `lossyCast(s,t)`: int→int по битам (сужение = lossy); same-size sign-flip lossy ТОЛЬКО для 32/64 (legacy-поведение сохранено, 8/16 разрешены); float→int ВСЕГДА lossy (дробная часть); int→float по мантиссе цели (f32=24, f64=53); size_t — прежние точечные пары (ширина профиль-зависимая). ГОТЧА: `tsName` даёт `uint8`/`uint16` (не `u8`) в тексте E204 — replace(/^int/,'i') не матчится с 'uint'. Спека-противоречие u32↔i32 (Safe-список vs код) разрешено в пользу кода: same-size 8/16 safe, 32/64 запрещены.

- **regen.ts** (`packages/tests/test/regen.ts`): регенератор expected.c — walkDirs (input.tsc+expected.c+без expected.error, без input.sh/json), substring-фильтры как runner, `metaToOpts` из `test/lib/meta-opts.ts` (вынесен из runner.ts; profile-loader из cli/src). compileTsc из dist → сначала `pnpm build`. Полный реген фазы 2: 1325 updated / 320 unchanged / 0 failed.
- **SelfCtx.promotedTypes (#325-фикс):** параметры/let внутри async poll-тела не имеют scope-символов (живут в state-struct, `exprToC(Ident)` подставляет `self->name` через `_selfCtx.promoted`) → `inferType` падал в `int32_t`-дефолт (маскировалось variadic-printf, печатало мусор). Фикс: `SelfCtx.promotedTypes: Map<name, ctype>` (async-emit из paramFields/bodyFields, generator из letFields) + Ident-ветка infer.ts читает карту при пустом lookup. Инлайн/promoted VarDecl определяют символы через `ctx.define` — но параметры так не ре-определяются, карта закрывает дыру.
- **runtime_wasm.h готча:** НЕ держать static Writer-объекты с адресами колбэков, вызывающих `_wasm_log`, — безусловная эмиссия тянет импорт в линкер даже без console (роняла 16-tooling/wasm/basic на host-gcc). Дефолт `NULL` + inline-диспетчер в `_tsc_wout/_tsc_werr`: неиспользуемые static inline не эмитируются.
- **Спека фазы 2:** примеры «скомпилированного C» с console-printf переведены на tsc_out_*: 03-strings-ownership (2), 10-async-ownership (1), 07-interfaces (vtable-narrowing → фактическая эмиссия), 06-closures (4 «// main:»), 04-primitives (1), 15-decorators (@log/@timing-примеры); 14-stdlib.md — раздел «Компиляция» console. printf остаётся юзер-API `std/libc` (Scalar-variadic) — это НЕ консоль.
- Прогоны фазы 2: 02(161) 03+04(697) 05+06+07(249) 08+09(316) 10+11+12(159+1skip, +новый кейс 10-async/async-console/string-param-log) 13(204+4skip) 14(309+3skip) 15+16+book(76) = ~2071 green. Замеченные несоответствия (не блокер): opt-array-index путь consoleCall не кидал E201 для i64 (основные пути кидают); `readMeta` в runner.ts — мёртвый код.

**Фаза 3 (#326) — AVR/ARM console-транспорты, RX, унификация вывода:**
- **runtime.h:** AVR stdout FILE-binding (`FDEV_SETUP_STREAM`) сохранён — обслуживает ТОЛЬКО user-printf/stdio из libc (PLAN-IO 7.1); собственный вывод рантайма — Writers. Новая arm-ветка writer: `TSC_CONSOLE_UART && (__arm__||__thumb__)` → semihosting `SYS_WRITE` через `bkpt 0xAB` (register-asm r0/r1); без отладчика BKPT останавливается — прод = свой Writer через bind. `tsc_print_str`/`_tsc_fprint_str` УДАЛЕНЫ. Диагностика (timers/trace/throw/panic) перенесена НИЖЕ tsc_err_*-семейства: порядок `_TscTimer → tsc_console_time → _tsc_console_report_ms (tsc_err_string+err_mem+_tsc_fmt_ms3) → time_end/time_log/trace → TSC_NES guard → tsc_throw/tsc_panic → _tsc_on_panic`. `.text`: time.c 4126→3186 (−23%), panic.c 3298→510 (−84%), 0 printf-символов в ELF (avr-nm).
- **std/{avr,hal}.h мерж (#326):** platforms/avr теневая копия УДАЛЕНА — оба заголовка выбирают real-hardware vs no-op ветки сами по `#ifdef __AVR__`; корпус (`-I runtime/`) и пресетные сборки компилируют один файл. `runtime/avr/{sleep,wdt}.h` — `#include_next`-диспетчеры (на AVR системный avr-libc, на desktop стабы; кодоген эмитит `<avr/sleep.h>` угловыми скобками). Готча: повторный анонимный `typedef struct {...} opt_u8;` = conflicting types (не redeclaration) — opt_u8 живёт в runtime.h:896, кодоген кладёт его в initial `_emittedOptStructs` и не эмитит.
- **serialWrite special-case** (`calls/conversion.ts`, паттерн decodeUtf8): C-сигнатура `(ptr,len)` несовместима с одним аргументом → String эмитит `tsc_avr_serial_write_str(s)` (PROGMEM-safe: `capacity==0` → `pgm_read_byte`, STR_LIT живёт во flash), `u8[]` → `.data,.length`. `serialRead()` блокирующий — только под gate `serialAvailable()`.
- **build.ts:** `-lpthread` выкинут для `_capabilities?.os === false` (arm-none-eabi без pthreads — hard link error), только `-lm`.
- **Кейсы:** 14-stdlib/avr/{serial-tx-rx-empty,serial-read-gated} [R] simavr байт-в-байт; 13-build/platform/build-arm-semihost — shim `arm-none-eabi-gcc` (argv-контракт: -DTSC_CONSOLE_UART, -DTSC_CONSOLE_BAUD=115200, -std=c11, -lm, НЕ -lpthread) + `grep tsc_out_str out/main.c`. Проверка arm-ветки runtime.h локально: `gcc -fsyntax-only -D__arm__ -DTSC_CONSOLE_UART` (host-gcc не ассемблирует bkpt, но типы/register-asm проверяет).
- Прогоны фазы 3: 02(161) 03(563) 04(134) 05(61) 06(139) 07(49) 08(257) 09(59) 10(86+1s) 11(45) 12(28) 13(205+4s) 14(311+3s) 15(25) 16(46) book(6) = ~2175 green; smoke 276/38 байт + diag (ms3-матрица, bound err-Writer, trace/throw) зелёный.

**Фаза 4 (#327) — process.std* как настоящие Reader/Writer, console.bind, stdin в раннере:**
- **Разрыв миров закрыт:** `TscReader/TscWriter` (fd-обёртки `{int32_t _fd}`) удалены — `process.stdin` → `Reader`, `process.stdout/.stderr` → `Writer` (infer.ts); C-имена вызовов НЕ менялись (`tsc_stdin()` и пр.) → мизерный blast radius. Canonical `Reader` в runtime.h (guard `TSC_READER_DEFINED`, зеркало Writer из #324) + кодоген-guard в `_handleStdIo` (typedefs.push — ПОСЛЕ include, поэтому std/io.h несёт СОБСТВЕННЫЕ guard-типы для custom runtimeHeader самодостаточности).
- **std/io.h rewrite:** три транспортные ветки (AVR USART0 / arm semihosting SYS_READC+SYS_WRITE / desktop POSIX+Win32 fds через `_tsc_io_fd_read/write`, self=`(void*)(intptr_t)fd`), каждая — `tsc_stdin()/tsc_stdout()/tsc_stderr()` (по значению) + `tsc_stdout_ptr()/tsc_stderr_ptr()` (static storage — для `console.bind(process.stdout)`: bind хранит УКАЗАТЕЛЬ, by-value временный dangling после стейтмента, `&(tsc_stdout())` не lvalue). RAW-канал: без \n→\r\n (это L2 console-фича). `_tsc_write_str_bytes`: String capacity!=0 → прямой vtable-write; capacity==0 (AVR STR_LIT flash) → побайтно pgm_read_byte. `_tsc_read_all/_tsc_read_line` через vtable (EOF = n==0). `tsc_pipe_async`: `#ifdef __AVR__ uint8_t tmp[64]` (стек AVR сотни байт) иначе 4096.
- **AVR UART RX-семантика:** `_tsc_io_uart_read` — блок на первом байте (RXC0), затем дренаж готовых; EOF на UART нет → readAll/pipe по stdin не завершаются сами (документировано). readAll/readLine тянут avr-libc malloc — на static-аллокаторе граница (🟡 в спеке).
- **Гейт embedded (dispatch.ts):** `os===false && !console_uart` → E300 с именем платформы (`'process.stdin' is not available on nes targets`); avr/arm с console_uart теперь РАЗРЕШАЮТ process.std*. Текст ошибки параметризован `ctx._targetName` — err-stdin-embedded переехал с avr на nes profile.
- **console.bind из TSC (calls/console.ts):** `console.bind(process.stdout)` → `tsc_console_bind(tsc_stdout_ptr())`; Ident с типом Writer → `tsc_console_bind(&(expr))`; `null` → дефолт; иначе E416. Спека #325-строки «ретаргет недоступен из TSC» перевернута.
- **Sync member-call write (П6-фикс на_AVR-кейсе):** `w.write("s")` / `process.stdout.write("s")` без await в statement-позиции раньше проваливался в общий member-путь → `tsc_stdout().write(STR_LIT(...))` — невалидный C (у vtable-структуры нет поля write). `_dispatchStdIo` (calls/stdlib.ts) расширен: ресивер = Ident(Reader/Writer) ИЛИ `process.std*`-Member → `tsc_stdin()/stdout()/stderr()`; String-аргумент → `_tsc_write_str_bytes(recv, s)` (flash-safe), Array_u8 → прежний vtable-вызов. На AVR (async:"none") это ЕДИНСТВЕННАЯ форма записи. await-форма не тронута (`_awaitInfoOf`: io-writestr/io-readline/io-readAll/io-writeAll/io-pipe — rawArgs `[_streamFn]`).
- **Раннер stdin.txt:** `run/runShell` принимают stdinData (stdin:'ignore' дефолт — EOF, никогда интерактивный терминал); `runAndCompare` читает `stdin.txt` из каталога кейса. Готча simavr: CR/LF байты UART рендерятся литеральными точками — консольный CRLF даёт `..`, raw LF одну `.`; `normalizeAvrOut` расширен `/\.\.+$/ → /\.+$/` (легитимных точек в конце строк avr-кейсов нет — проверено grep'ом).
- **Кейсы (+6):** io/{accept-reader [R] stdin→Reader-параметр, bind-process-stdout [R], read-line [R] main_state+stdin.txt, pipe [R] stdin.txt-эхо, write-sync [R] desktop sync-write} + avr/io-stdout-uart [R] simavr (sync write, только TX — simavr RX не подаёт); 8 io-expected.c реген CLI; stdin/stdout/stderr/reader-interface/writer-interface — TscReader→Reader+guard.
- Спека: 14-stdlib.md (console.bind, §process.std*, §std/io с C-представлением + readAll→u8[], таблица 🟡 embedded), 14-stdlib-avr.md (§std/io на AVR: RX-семантика, границы malloc/async, таблица кейсов), CORPUS.md (stdin.txt соглашение + io-чеклист).
- Прогоны фазы 4 (2026-12-01): 02(161) 03(563) 04(134) 05(61) 06(139) 07(49) 08(257) 09(59) 10(86+1s) 11(45) 12(28) 13(205+4s) 14(341+4s: io 14✓ avr 12✓ …) 15(25) 16(46) book(6) = 2205 green / 9 skipped. [Постфактум: «341» задваивал io/avr — они внутри полного 14-stdlib; честный счёт 315+3s, канон 2179/8.]

**Фаза 5 (#328) — раны console: E416-композит, timeLog, unknown method, wasm String:**
- **E416-композит:** финальный фолбэк processArg `tsc_out_i32((int32_t)(expr))` на Array_*/классах/интерфейсах = невалидный C (cast структуры к скаляру) → теперь E416 `console.X() cannot print a composite value of type 'T': print its fields or elements individually`; Array-имя рендерится рекурсивно (`Array_i32` → `i32[]`), скаляры остаются на фолбэке. JS-подобная печать композитов — потом (PLAN-IO 8.5).
- **timeLog:** `tsc_console_time_log` УЖЕ был в runtime.h — рана была чисто кодогеновая (молча печатала label как обычный лог). Ветка рядом с time/timeEnd, дефолтная метка `"default"`.
- **Неизвестный метод:** whitelist `_KNOWN_CONSOLE_METHODS` в начале consoleCall (log, info=alias log — тот же поток, warn, error, debug, trace, time, timeEnd, timeLog, bind, bindErr); всё вне списка → E416 `unknown console method 'console.foo()'`. Раньше опечатка молча логалась (П6-тихий-баг).
- **wasm String canonical (#328, runtime_wasm.h):** `{ptr,len,cap}` → каноническая heap-форма `{data,length,capacity,_refcount}` + `STR_LIT/STR_LIT_RUNTIME` + `tsc_string_retain/release`; `tsc_out_string/tsc_err_string` читают канон-поля; мёртвые `tsc_str_from/tsc_str_free` удалены. ДО этого ЛЮБАЯ строка на wasm не компилировалась (STR_LIT в хедере отсутствовал, эмиссия ссылалась на него и на tsc_string_release).
- **wasm host-стабы:** JS-импорты `_wasm_log/_wasm_random_seed/_wasm_time_now` под `#if defined(__wasm__)||defined(__EMSCRIPTEN__)` — реальные импорты, иначе inline-стабы (log → fwrite stdout, seed фикс 0x9E37…, time → clock ms). Причина: раннер ЛИНКУЕТ wasm-кейсы host-gcc (mingw) — без стаба undefined reference; real-vs-stub паттерн #326 в одном файле.
- **Кейсы (+6):** console/{err-log-object,err-log-array,err-unknown-method} [E] E416, time-log [F] (tsc_console_time_log в expected.c), info-alias [R], 16-tooling/wasm/log-string [F profile:wasm] — прогоняется через host-gcc-линк, ловит отсутствующие STR_LIT/tsc_string_release.
- Спека: 14-stdlib.md Globals (info alias, timeLog в примере, строка E416-композит в таблице форматирования, полный список методов + E416 на unknown, время-вызовы → tsc_console_time/_log/_end, wasm-абзац про канон String и стабы).
- Прогоны фазы 5 (2026-12-01): 02(161) 03(563) 04(134) 05(61) 06(139) 07(49) 08(257) 09(59) 10(86+1s) 11(45) 12(28) 13(205+4s) 14(320+3s) 15(25) 16(47) book(6) = 2185 green / 8 skipped.

**Фаза 6 (#329) — retro-wiring: runtimeHeader в built-in профилях + честные retro-дефолты консоли + std/nes:**
- **Тонкие retro-хедеры (дизайн-решение):** `runtime_{nes,genesis,spectrum}.h` = `#define TSC_<PLAT> 1` + `TSC_EMBEDDED 1` + MMIO-дефайны ДО include + `#include "runtime.h"` + периферийные хелперы после. НЕ полные копии контракта: wasm-рана #328 (canonical String разошёлся с эмиссией) показала цену дублей — один контракт String/tsc_out_*/Writer/timers в ядре, платформенные ветки по `TSC_*`-макросам. Старые ~200 строк дубликатов (opt_u8, tsc_string_*, tsc_nes_print_*, TSC_NES_NO_HEAP) удалены.
- **Профили:** `profiles/{nes,genesis,spectrum}/index.d.tsc` + `runtimeHeader: "runtime_<plat>.h"` (валидация profile.ts: `^[A-Za-z0-9_.-]+\.h$`, только имя файла). Раннер передаёт `-I packages/compiler/src/runtime` — retro-хедеры резолвятся, host-gcc компилирует nes-кейсы (mingw).
- **Ядро runtime.h:** retro-ветки sink-блока после arm: `TSC_GENESIS && SGDK` → kprintf (чанки NUL-terminated, tmp[128]); `TSC_SPECTRUM && Z88DK` → putchar; прочие TSC_NES/GENESIS/SPECTRUM → честный документированный discard (Writer, write возвращает len — спекированное поведение, не тихая потеря). TSC_NES-часы: `_tsc_frame` (static volatile u16), `_tsc_init` = PPU warm-up (2× VBlank wait), `tsc_performance_now` = frames × 16.67ms — первой веткой до `#elif defined(_WIN32)`.
- **Рана ядра (П6-фикс):** `tsc_graphemes_next` вызывал `pgm_read_byte` под голым `TSC_EMBEDDED`, а `_progmem` выставляется ТОЛЬКО на `__AVR__` (tsc_codepoints) → implicit declaration на nes. Гвард `#ifdef __AVR__` по образцу `_tsc_iter_getc` (строка ~3585). Инвариант на будущее: любое использование pgm_read_byte гвардится `__AVR__`, не TSC_EMBEDDED.
- **std/nes (пилот retro-ввода):** registry-модуль без include (`platformCheck: 'nes-only'` → E300 при `ctx._targetName !== 'nes'`), handler `_handleStdNes` по образцу `_handleStdAvr`: `ctx.define(name, {ctype, funcName: name, varKind:'const'})` — funcName-рендер даёт голый C-идентификатор (`readJoy1()` вызов, `PAD_A` → #define из хедера), деклараций в C нет, unknown имена не регистрируются → E419. Реализация в runtime_nes.h: `nes_read_joy(volatile uint8_t*)` (strobe + 8-бит сдвиг) + `#define readJoy1/2()`.
- **Готча C-комментариев:** последовательность `*/` внутри блочного комментария (`tsc_out_*/tsc_err_*`) ЗАКРЫВАЕТ комментарий — остаток строки парсится как C (`unknown type name`). В // -комментариях безопасно.
- **Кейсы (+3):** nes/read-joy [F] (readJoy1 + PAD_A/PAD_START маски), nes/console-noop [F] (host-gcc smoke TSC_EMBEDDED-веток: tsc_out_str через discard), nes/err-std-nes-desktop [E] E300. CLI-проба: `--platform nes` (НЕ --profile); реген — по-кейсовые папки `.tsclang-tmp/regen/<name>/` (одна папка на всё = перезатирание).
- Спека: 13-platform-capabilities.md (runtimeHeader-описание + built-in retro-профили, console_uart-строки → Writer-транспорт и честные дефолты retro, posix → NES frame-clock), 14-stdlib.md (retro-дефолты в §Компиляция console, строка std/nes в таблице, раздел ## std/nes), INDEX.md (std/nes).
- Прогоны фазы 6 (2026-12-01): 02(161) 03(563) 04(134) 05(61) 06(139) 07(49) 08(257) 09(59) 10(86+1s) 11(45) 12(28) 13(205+4s) 14(320+3s) 15(25) 16(50) book(6) = 2188 green / 8 skipped.

## 22. #330 — std/keys: события клавиатуры (фаза 7 PLAN-IO, шаги 1–4 COMPLETE)

**Шаг 1 (3cbf9111) generic Channel\<T\>:** `new Channel<Point>(8)` — ленивый `TSC_CHANNEL_DEF(T, ident)` в typedef-секции (до обёртки `Channel_T`), `tryReceive` нескаляров — генерируемая portable static inline (без GCC statement-expression). RUNTIME_CHANNEL_IDENTS = {i32,i64,f64,bool,u8,KeyEvent} — покрыты runtime.h.

**Шаг 2 (1e08a9e2) embedded static-каналы:** `allocator: "static"` → BSS-массив + кольцо, `tsc_channel_init_T(&ring, data, cap)`; heap-операции create/release на embedded отсутствуют физически. E301 на не-литеральную ёмкость.

**Шаг 3 (b264806f) std/keys:** модель «события ≠ текст» — KeyEvent `{code:u16 HID, key:char ('\0'=непечатаемый — упрощение PLAN-IO char|null), mods:u8 (Ctrl1/Shift2/Alt4/Gui8), down:bool}`, KeyCode ~115 HID Usage ID в runtime.h. Desktop-транспорт `std/keys.h`: `tsc_keys_events()` — ленивый статик-канал(128) + batch-read stdin до EOF → ANSI-декодер (стейт-машина ground/esc/csi/ss3); `tsc_keys_feed(buf,n)` публичен (точка входа embedded UART-транспорта). Кодоген: `keyboard` namespace-символ (`_isKeysNamespace`), setRawMode/events; `events.poll()` → `tsc_event_poll_KeyEvent` (literal tryReceive, без NULL-гарда — `-Waddress`); narrowing `if (ev != null)` → юзер пишет `ev.code` (Ident И Member ветки infer разворачивают narrowed opt). Готчи: (а) KeyEvent/KeyCode регистрируются в classes БЕЗУСЛОВНО при любом импорте std/keys (registry — не scope, юзеру символ не утекает); (б) парсер: `"A"` и `'B'` — оба литералы, двойные кавычки → litType 'string', одинарные → 'char'.

**Шаг 4 (текущий коммит) ISR→Channel→poll + раны:**
- **ObjLit char-поле:** `{ key: 'a' }` рендерилось `STR_LIT("a")` (нетипизированный exprToC в ObjLit-ветке dispatch.ts) → невалидный C. Фикс: ObjLit строит Map поле→ctype из `ctx._expectedType` (vardecl ставит его перед exprToC(init)), Literal string/char в поле char/uint8_t → числовой код (`97`, u8 с `U`). Кейс 03-types/char-type/struct-lit-char [R].
- **Static-канал на файл-уровне:** top-level канал, захваченный `@isr`, рендерится `static` → вызов `tsc_channel_init` в статик-инициализаторе = non-constant C error. Фикс: константный инициализатор `{ ._data = …, ._cap = … }` (BSS-нули покрывают _len/_head/_closed), локальные и файл-уровневые декларации одинаково валидны.
- **E416 на канальные раны:** `ch.length()` (свойство со скобками) и неизвестный метод (`ch.pop()`) молча рендерились в невалидный C (`ch.length` на обёртке без поля) → теперь E416 в канал-ветке calls/concurrency.ts. Кейсы err-length-call, err-unknown-method [E].
- **Кейс avr-isr-events [F avr]:** @isr("PCINT0") → KeyEvent-литерал → trySend; main — tryReceive + narrowing. Спека: фантомы keyboard.read() в 13-build.md (Spectrum-пример → Channel<KeyEvent>+KeyCode-ключи) и 14-stdlib.md (inputTask → keys.tryReceive) заменены на канонический embedded-паттерн; 11-concurrency — константный инициализатор + E416-строка; 14-stdlib-keys.md — embedded-пример + таблица кейсов.

- Прогоны фазы 7 (2026-12-02): 02(161) 03(564) 04(134) 05(61) 06(139) 07(49) 08(257) 09(59) 10(86+1s) 11(50) 12(28) 13(205+4s) 14(324+3s) 15(25) 16(50) book(6) = 2198 green / 8 skipped.


## 23. #331 — честный async + исполнение ввода (фаза 8 PLAN-IO)

**Шаг A — инкрементальные poll (io.h):** awaitable'ы несут собственный прогресс: init НЕ делает I/O (только malloc/копирование аргументов), poll продвигает передачу ровно одним vtable-вызовом (readLine — 1 байт, readAll — read в хвост + рост x2, writeAll/write_str — один write, pipe — «дописать pending-чанк, иначе read-чанк»; AVR-чанк pipe 64 байта против 4096 desktop). `_done` при EOF/полном переносе. Удалены мёртвые sync-хелперы `_tsc_read_all`/`_tsc_read_line`. **Ограничение (документировано):** poll блокируется до доступности данных на блокирующих транспортах (desktop fds, AVR UART) — кооперативность между чанками, не select/IOCP. Эмиссия C-структур/функций не менялась → корпус не флипал.

**stdin в раннере (унаследовано от #330):** `stdin.txt` в папке кейса → stdin бинарника ([R] desktop only; без файла — /dev/null). Кейсы [F]→[R]: read-all, write-all, write-str (+ expected.out); новые pipe-multiline и pipe-big (16×1025 байт = 4 чанка по 4096 — регресс прогресс-логики pipe). Канонический паттерн [R]-async: `async function main(): Promise<void>` → `while (!_main_sm._done) main_poll(&_main_sm);`.

**Шаг B — readLine EOF `string | null` (opt_String):**
- **takeFn-механика:** `AwaitInfo.takeFn` — когда пользовательский тип ≠ сырому `_result` (readLine: String + флаг `_eof` → opt_String). async-stmt.ts рендерит `opt_String line = tsc_read_line_take(&self->_await_0);` вместо `._result`. `opt_String {bool has_value; String value;}` — гвард `TSC_OPT_STRING_DEFINED` в io.h И net.h (socket-кейсы не включают io.h). socket.readLine — тот же контракт (`tsc_socket_readline_take`), спека обещала null с #326.
- **Generic-фиксы opt-narrowing (попутные баги, найдены кейсом):** (а) `if (x == null) A else B` не сужал x в else — `==`/`===`-форма вообще не обрабатывалась (control-flow.ts ловил только `!=`); теперь narrowElseVar — как unknown-narrowing; (б) narrowVar не снимался на границе else → в else-ветке `x != null`-формы рендерился `.value` на пустом optional; (в) narrowed promoted-переменная: dispatch.ts строил `x.value` мимо promoted-механики → `first` без `self->` (undeclared); (г) печать не-narrowed opt_String → числовой fallback с кастом агрегата (невалидный C) → теперь `"data"/"null"` как у opt_string.
- Реген ok-checked-cast (13-build): `===`-narrow улучшил эмиссию (`tsc_out_i32(result.value)` без каста-обёртки).
- Кейсы: read-line-eof [R] (hello→eof, оба пути null-check), read-line и socket-readline переведены на канонический `if (line == null) … else console.log(line)`.

**Спека:** 14-stdlib-io.md переписан (vtable Reader/Writer, awaitable-структуры с прогрессом, таблица функций c take, §Poll-семантика фазы 8, ограничения платформ, таблица тестов с видами), 10-async.md — раздел «Await ввода-вывода (std/io) — poll-семантика» (контракт + сгенерированный C + EOF), 14-stdlib-net.md (readline-строка с take/opt_String), 14-stdlib.md (пример null-check).

- Прогоны фазы 8 (2026-12-02): 02(161) 03(564) 04(134) 05(61) 06(139) 07(49) 08(257) 09(59) 10(86+1s) 11(50) 12(28) 13(205+4s) 14(327+3s) 15(25) 16(50) book(6) = 2201 green / 8 skipped (+3 кейса: pipe-multiline, pipe-big, read-line-eof).


## 24. #332 — сверка спеки I/O с реальностью (фаза 9 PLAN-IO, финал эпика #323)

Docs-only, код/корпус не менялись. Готчи ревизии: греп фантомов обязан искать и **строчные** имена (`uart.available()` мимо `UART\.`-паттерна) и имена объектов без точек-методов (`Pin.LED` — объекта `Pin` нет ни в hal_types.h, ни в dispatch; `std/serial`/`std/gpio` из старого текста про process — модулей нет, реальные embedded-модули `std/hal`+`std/avr`). Канонические реальные API для примеров: `UART.available()/read()→opt_u8/write()` (std/hal), `ADC.read(ch)` (std/avr), `serialRead()` под gate `serialAvailable()` (std/avr), `new Channel<T>(n)` + trySend/tryReceive для ISR-событий (#330). DMA-контроллера нет — паттерн 3 в 10-async переписан на Channel+ISR с явной пометкой «не реализовано» (легитимная альтернатива чистке по DoD). Легитимные не-фантомы: `const enum Pin` (03-enum.md — пользовательский enum), `adcRead()`/`playMusic()` (гипотетические юзер-функции в примерах о другом). Правки: 10-async.md (паттерны 1–3 + uart.write→UART.write), 13-build.md (blink Pin.LED→13, readSensor/serialMonitor), 14-stdlib.md (std/serial→std/hal/std/avr; blinkTask), 14-stdlib-io.md (+строка accept-reader — кейс был не в таблице), INDEX.md (строки process.std* и std/io актуализированы под #326–#331). Прогоны-санити: 14-stdlib 327+3s, book 6 — зелёные. Эпик #323 (фазы 1–9 = #324–#332) закрыт.

## 25. #346 — Generic Type Aliases (COMPLETE)

`type Nullable<T> = T | null`, `type Pair<A, B> = { first: A; second: B }`, `type Tree<T> = { value: T; kids: Tree<T>[] }` — мономорфизация в точке использования.

**Механика (ядро `codegen/types/generic-alias.ts`):**
- Объявление НЕ резолвится: visitTypeAlias при `typeParams.length` складывает `GenericAliasInfo {name, cname, params, body}` в `ctx._genericAliases` и выходит.
- Использование с аргументами (`Nullable<i32>`) ловится в resolveType TypeRef-ветке → `monoGenericAlias`: **AST→AST подстановка** (`substituteTypeParams` — рекурсивно по всем kind'ам TypeAnn, параметр → аргумент) → резолв инстанцированного тела обычным `resolveType`.
- Прозрачные инстансы: тело после подстановки резолвится в существующий C-тип → `Nullable<i32>`→`opt_i32`, `Id<u8>`→`uint8_t`. Wrapper-семантика наследуется: `type R<T> = Arc<T>` + `R<i32>` → E106 как напрямую.
- Именованные инстансы: тело TypeObject/TypeTuple → `Pair_i32_string` / `Tup_i32_f64` (cname + C-имена аргументов), эмит как рукописный struct-alias (`emitGenericStructInstance`: E414 на методы, E107 by-value self-ref, `ctx.classes.set(instName, …)`).
- **Кеш ДО резолва полей** — механизм рекурсии: `_genericAliasInstances.set(key, instName)` ДО цикла полей, чтобы `Tree<T>[]` в поле взял имя из кеша; `_referencesTypeAlias(body, aliasName)` (косвенная рекурсия через массив) → ранний `_ensureForwardDecl(instName)` (`typedef struct Tree_i32 Tree_i32;`). Нерекурсивный Pair остаётся анонимным typedef.
- In-flight guard (`_genericAliasInFlight`) для скалярной рекурсии `type A<T> = A<T>` → E107.
- Ключ кеша = имя алиаса + **резолвнутые C-типы аргументов** (не синтаксис): `Nullable<number>` и `Nullable<f64>` на desktop — один инстанс.

**unwrapGenericAlias в visitFuncDecl (func.ts):** сигнатуры нормализуются до корневого TypeRef (`ReaderOf<Node>` → `Ref<Node>`), идемпотентно, мутирует params/returnType. Закрывает ВСЕ name-based borrow/move-проверки ('Ref'/'Mut'/'Arc' в call-dispatch и пр.) разом — иначе авто-`&x` у Ref-параметра не срабатывал. Не-TypeRef тела (struct/value) возвращаются как есть — проверки не должны срабатывать.

**ObjLit expected-type каскад (dispatch.ts):** вокруг `exprToC(value)` поля ставится `_expectedType` = тип поля (try/finally) — пустые массивы-литералы полей, decimal, nested ObjLit получают объявленный тип (`Tree<T>[]` поле → правильный `Array_Tree_i32`).

**Ошибки:** E120 ×2 (no-args `Nullable` без `<T>`; arity 1 вместо 2), прецедент «Promise requires a type argument». E106/E107/E414 наследуются.

**Готчи:**
- Парсер — source of truth для TypeTuple: элементы несут `typeAnn`, а НЕ `type` (декларация ast.ts врёт) — substituteTypeParams кастует `as unknown as {typeAnn}`.
- После правок src — `pnpm build` перед прогонами (runner резолвит @tsclang/compiler из dist).

**Не поддержано (задокументировано в спеке 03-type-aliases.md):** default type params (`type Res<T, E = ErrCode>` — синтаксическая ошибка), constraints на type-параметры алиаса.

+10 кейсов 03-types/generic-alias (03-types: 582→592). Спека: 03-type-aliases.md раздел «Generic Type Aliases» + INDEX.md.

## 26. #347 — Discriminated Unions + Nullable Literal Unions (шаги 1–7)

`type Res = { ok: true; value: i32 } | { ok: false; error: i32 }` → tagged struct без boxed-динамики.

**Ядро `codegen/types/discriminated-union.ts`:**
- `detectDiscriminatedUnion(ctx, typeAnn)`: все листья TypeObject; общее поле; литералы одного kind (bool|string); значения попарно различны. Иначе null → дальше по цепочке замков.
- `emitDiscriminatedUnion(ctx, name, cname, info)`: bool-тег → `typedef struct { bool ok; union {…}; } Res;`; string-тег → `<cname>_tag` enum + `values[]` + класс-енум с `enumConstPrefix: cname` (константы `Shape_circle`, НЕ `Shape_tag_circle`).
- ClassMeta DU-поля: `isDiscriminatedUnion, tagField, tagKind, tagMembers, tagVariantFields` (+общий `enumConstPrefix`). Payload-слот по имени; одно имя в разных вариантах = один C-тип, иначе E109.
- Точки вызова: types-alias TypeUnion-ветка (первым делом) и monoGenericAlias (body TypeUnion + disc → именованный инстанс `Res_i32_string`, кеш ДО эмита как у struct-инстансов).

**enumConstPrefix — 6 точек SLU-маппинга** литерал→константа (assign.ts, call-dispatch.ts, control-flow.ts switch, async-stmt.ts, vardecl.ts, operators.ts): `${def.enumConstPrefix ?? type}_${val}`. Бонус: обычные SLU тоже получили сравнение `d == "north"` через operators-перехват.

**Per-tag `_free`** (`_ensureClassFree` DU-ветка): release активного варианта — String-payload + class-payload каскад `${freeFn}(&self->f)` в том же arm (#355 п.7; поле нескольких вариантов — в каждом arm, активен один); string-тег → `switch` по тегу, bool-тег → `if (self->ok)`.

**W016** (unchecked payload read): эвристика W014 — `_collectMemberReads` собирает `name.prop` Set на тело функции; чтение payload без любого чтения `name.tagField` → warning. Дедуп `_duUnwrapWarned`. Save/restore в func.ts, сеттинг в program.ts рядом с W014.

**Nullable literal unions (ш6):** `type M = "a"|"b"|null` → SLU-енум + `_typeAliases(name→opt_M)` + `_pendingOptTypedefs(opt_M→M)` (resolveType вернёт opt_M через _typeAliases-ветку — она ПОБЕЖДАЕТ classes-lookup); `type L = 1|2|null` → carrier typedef + тот же opt-набор (numeric-ветка фильтрует null-листы через `_isNullLeaf`). Литерал в vardecl/assign перехватывается ДО общего opt_-wrap: string → `{true, M_a}` c E114-member-check, number → только member-check. Сравнение `m == "yes"` (opt_ + SLU-underlying по `_pendingOptTypedefs.get(optT)`) → `m.has_value && m.value == M_a`; `!=` → `!(…)` целиком (null ≠ любому значению, TS-семантика). Внутри narrowing `if (m != null)` inferType уже сужен до SLU → обычный SLU-путь (`m.value == M_a`), opt_-перехват не нужен.

**Замки:** инлайн `"a"|"b"[|null]` в позиции типа → E109 named-alias (resolve.ts TypeUnion-хвост, симметрично numeric — раньше тихий `void *`, дыра закрыта по П6); object-юнион без валидного тега (untagged/не-литеральный тег/дубликаты) → специфичный E109 с подсказкой про тег; ObjLit-тег не литерал kind → E414; значение тега вне tagMembers → E114.

**Готчи:**
- tagFieldAnn обязан использовать TSC-имя `'boolean'` (не `'bool'` — E106).
- expected.c НЕ содержит `[R]`/`[F]`-маркер — kind определяется по файлам (expected.out → R). Маркер в файле = вечный diff.
- payload-печать: `tsc_out_f64((double)(s.r))` с кастом.
- Write-инструмент резолвит относительный путь от ТЕКУЩЕГО bash-cwd (после `cd` в подкаталог пути ломаются) — и `mv src dst` при существующем dst кладёт src ВНУТРЬ. Оба пойманы прогонами.
- Носитель numeric-юниона в CLI-дефолте = double (defaultNumber), не i32 — expected.c писать по фактической генерации `--out-dir .tsclang-tmp/`.

Кейсы: +4 DU (03-types/discriminated-union), +2 nullable-literal-union (03-types), +7 errors (09-errors/discriminated-union: payload-no-tag W016, err-inline-nullable-slu, 5×err-du-*). Прогоны: 03-types 598, 09-errors 66, все фазы зелёные. Спека: 03-type-aliases.md (DU-раздел, nullable SLU/numeric, named-alias правила) + INDEX.md + 01-design.md (дивергенции: runtime union без тега, narrowing только по тегу).

## §27. #348 — throws-Result: единый эмиттер typedef

Один хелпер `codegen/types/result.ts` → `emitThrowsResultTypedef(ctx, spec, opts)` заменил 5 ручных дублей `typedef struct { bool ok; union { … } } Result_<V>_<E>`: `top-level/func.ts`, `top-level/decorators.ts` (были идентичны), `async/async-emit.ts`, `async/generator.ts`, `misc/emit-helpers.ts` (spawn env).

Ключевое:
- **opts.sink**: `'addTop'` (роутинг в typedefs-секцию; func/decorators/helpers) vs `'topLevel'` (напрямую; async/generator держат Result рядом со state-структурой). Механика `addTop` см. output-buffer.ts: `_inTypedefBlock`-роутинг, `typedefs.push('')` после multi-компаньона.
- **Дедуп**: `_emittedResultTypes` по имени Result; multi-throw `_ErrTag_/_ErrUnion_` — по `_emittedResultErrKeys` (errKey). `blankBefore: true` — `_topBlank()` только при реальном эмите (topLevel-sink).
- **Формат**: multi-throw — многострочный (как func.ts исторически), single — однострочник. void → `int _dummy`.
- **Фиксы латентных багов** (поведение изменилось только там, где раньше был невалидный C):
  - generator.ts эмитил Result-typedef БЕЗ дедупа → два генератора с одинаковым `Result_i32_GenErr` = redefinition в C. Регрессионный кейс: `10-async/generators/two-gen-same-result` ([R], в expected.c ровно один typedef).
  - emit-helpers.ts (spawn) дедупил по errKey, а не по resultType → мог «съесть» чужой `Result_void_X` при уже эмитированном `Result_i32_X`.
- **Пробел, отпочкован в #349**: `_free_Result_*` из спеки 09-cleanup не существует; пойманные/проигнорированные ошибки с owned-полями не освобождаются.

Инвариант: C-output байт-в-байт (66 тестов 09-errors без правки expected.c). Корпус после: 2243 passed / 8 skipped (+1 кейс). Спека не менялась — рефакторинг без изменения документированного поведения.

## §28. #349 — деструкция пойманной ошибки: Result_<V>_<E>_free

Пойманная try/catch-ошибка с owned-полями (динамический `message`) раньше утекала — никто её не release'ил. Спека 09-cleanup описывала `_free_Result_*`, которого не существовало.

Механика:
- `codegen/types/result.ts` → `ensureResultFree(ctx, spec)` — дедуп по `_emittedResultFrees` (по resultType). Эмитит `static void Result_V_E_free(Result_V_E *r) { if (!r->ok) { … } }`. TscError — inline `tsc_string_release(r->error.message);`; юзер-классы — `X_free(&r->error)`. Multi-throw — `switch (r->error.tag)`, слоты `&_0`/`&_1` (НЕ `&r->error` — это `_ErrUnion_`, иначе incompatible pointer). Возвращает null, если ни один error-arm не владеет строками → вызова не будет.
- Вызов — один, в `stmt/match.ts` `_emitTryCatchResult` после закрывающей `}` catch-цепочки (до finally). Happy path бесплатен: дискриминант внутри.
- `_ensureClassFree` (top-level/class.ts) расширен: throws-класс всегда получает `X_free` (пусть без собственных string-полей) — встроенный `TscError _base` владеет `message`. `_getStringFields` базу не видит (только собственные fields), поэтому флаг `_isThrowsClass` решает.
- Debug-счётчик (desktop-ветка runtime.h): `tsc_debug_live_strings()` — инкремент в `_tsc_str_make` при cap>0, декремент при `--rc==0`. Тесты баланса печатают его native-printf (native — ТОЛЬКО statement; tsc_out_* и printf делят stdio-буфер, порядок сохранён).
- **Семантика владения при раннем выходе**: `return`/`throw` из catch-арма выполняются ДО free → владение уходит с копией, финальный поглотитель release'ит. `throw e` (rethrow) корректен: копия уходит наверх, там один release. Доказано кейсом `09-errors/cleanup/rethrow-arc-balance` ([R], start=0/end=0).

Известные границы (не этой итерацией):
- `return`/`break` из catch без throw — выходят до free → утечка остаётся (нужен catch-cleanup-стек: free перед early-exit, НО `throw e`-rethrow нельзя освобождать — перенос владения).
- async try/catch (`async-stmt.ts:279`) — ошибка живёт в `self->_await_N._result`, не release'ится.
- value-слот Result (String) извлекается копией без retain; Arc<T>-value закрыт #370 (extraction = move, §31); остаётся: ранние `return`/`throw` из happy-блока extraction-позы не release'ят Arc (early-exit утечка — лучше прежней «утечки всегда», follow-up).
- Cleanup слеп к string-полям юзерской базы `extends Foo` (не-Error): `_getStringFields` не ходит по иерархии.

Корпус: все секции зелёные по фазам; реген expected.c: 8 кейсов 09-errors + 4 кейса 14-stdlib (3 pool через `test/regen.ts` — у них meta.json `"profile": "avr"`, голый CLI даёт desktop-вывод!) + 2 новых [R]-кейса cleanup.

## §29. #352 — W017/E421: transient-строки на `allocator: "static"`

Проблема: на static-профилях динамические строки живут в ring pool `_tsc_str_pool` (256Б, runtime.h), который молчаливо заворачивается; retain/release = no-op → хранение такой строки в долгоживущем хранилище = молчаливая порча. Решение: warning **W017**, strict-правило `no-transient-string` (16-е в strict-rules.ts) эскалирует в **E421** (по образцу W012→E125, W015→E420).

Механика:
- Единая точка `ctx._warnTransientStringStore(node, dest)` (codegen.ts): гейт `_allocatorName !== 'static'` → return; strict → `errorCode('E421', {dest})`, иначе `warnCode('W017', {dest})`.
- **Точки вызова** — только long-lived storage; локалы молчат: (1) dispatch.ts VarDecl top-level init; (2) assign.ts `+=` String — безусловно (конкат сам аллокация); (3) assign.ts Ident `=` String — гейт `ctx._topLevelVarNames.has(name)`; (4) assign.ts Member/Index `=` String — безусловно (ловит append-идиому `a[a.length]=v`); (5) method-dispatch push (string-элементы); (6) staticMap set; (7) map set; (8) stdlib HashMap set; (9) new-expr classInitLiteral String-поля (WeakSet `_warnedFieldInits` — литерал эмитится на каждый `new`).
- **`_topLevelVarNames`** (func-ref-vars.ts `collectTopLevelVarNames`, сеттится в program.ts рядом с `_funcRefVars`): top-level VarDecl/VarDecls имена минус шадоуящиеся локалы/params внутри FuncDecl/ExtensionFunc (рекурсивный walk). Консервативно: не-функциональный шадоуинг не учтён (локал в блоке не удаляет имя из top-level набора).
- **`_isHeapStringInit` расширен**: `String.fromCharCode` и `JSON.stringify` — безусловно, БЕЗ inferType (JSON-infer имеет side-effect `_lastSuppressConst`, который бы утечь в последующую эмиссию). Следствие: vardecl.ts:1732 конвенция (String + heapInit → non-const + `tsc_string_release` cleanup) теперь корректно ловит JSON.stringify → реген 5 expected.c (json stringify-{bool,number,string}, decimal json-stringify-{d32,d64}).
- **Тест-механика**: meta.json `{"allocator":"static"}` — desktop-таргет + static-аллокатор (без avr-ограничений fpu/i16 — рабочий вариант для W017-тестов); `expected.warning` — каждая trim()-строка substring рендера.

**Split-init продвигаемых static-глобалов (попутный баг-фикс)**: promoted top-level `const x = <runtime-init>` на static-профилях эмитил `static T x = tsc_string_concat(...)` / `= tsc_map_create_...()` — невалидный C («initializer element is not constant»). Финальное условие в dispatch.ts: `_hasCallNode(init) || (node.typeAnn && (_isHeapStringInit(init) || (init.kind === 'New' && !ctx.classes.has(init.name))))` → zero-init decl + runtime-присваивание в source-позиции (deferredStaticInits/mainStmts). Гейты выведены эмпирически: New только для runtime-API (Map/Array/... — create call); юзер-класс New остаётся прямым путём (classInitLiteral = константный compound literal — НО дефолт-поля с concat всё равно невалидны, см. issue ниже). typeAnn-гейт на New/heapString — прецедент `_loopVarGlobals` («Type must be statically derivable here»); без него unannotated `const ch = new Channel<u8>(4)` split'ился → выводился double → ломал error-тесты 11-concurrency.

Кейсы: 12 новых `16-tooling/static-strings/` (warn-*: global-init, global-assign, field-assign, field-pluseq, array-elem, array-append, array-push, map-set, field-default; no-warn-local, no-warn-desktop; err-strict E421). Готча mingw: идентификатор `log` конфликтует с math.h — в тестах переименовано в `logger`.

Найденные пре-существующие баги (НЕ чинить в #352, отдельные issues): ~~`@static new Map` → `tsc_staticmap_set_*` не инстанцируется, `==`-ключи, inline StaticMap `.set`, HashMap string-value~~ — **починены в #363/#364 (916ea64e, §30)**. Осталось: promoted runtime-init дыры без typeAnn (unannotated New → double) и юзер-класс с concat-дефолтом поля → невалидный static init.

## §30. #363/#364 — per-specialization эмитция static/hash map (916ea64e)

Операции коллекций генерируются в `.c` по требованию, не макросами из runtime.h:

- **`calls/embedded-collections.ts`** — единственный эмиттер: `_ensureStaticMapFn(ctx, op, sfx, kCType, vCType)` (set/get/has/delete/clear, linear scan) и `_ensureHashMapFn(ctx, op, sfx, vCType)` (set/get/has/delete, djb2 + linear probe). Идемпотентность — `Set<string>` `${sfx}:${op}` на ctx (`_emittedStaticMapFns`/`_emittedHashMapFns`), строки идут через `ctx.addTop` (до функций и main). Ключи: скаляры `==`, String — `tsc_string_eq`; несравнимый ключ → E418 (top-level/dispatch.ts для static Map, vardecl.ts для HashMap).
- **HashMap E418 до E304**: TypeError о не-String ключе проверяется ДО платформенного шлюза (как capacity-check) — на desktop видна причина, а не «std/embedded требует embedded target».
- **Backward-shift delete**: наивный `used[h]=false` рвёт кластер пробинга — ключи, прошедшие мимо слота, недостижимы. Записи из хвоста подтягиваются в дыру (`d_hole < d_j` циклические дистанции), цикл `j != h` обязателен (полная карта иначе зациклится/переселит сам удалённый ключ).
- **AVR PROGMEM-готча (главный вывод)**: на `__AVR__`+`TSC_EMBEDDED` `STR_LIT` = `PSTR(...)` → `String.data` указывает в flash; **любой побайтовый обход String в runtime — только через `_tsc_str_get(&s, i)`** (pgm-aware при `capacity == 0`). Голый `s.data[i]` читает мусор data-space; старые statement-expression макросы маскировали это (avr-gcc constant-foldит progmem-загрузки при инлайнинге), реальные функции при `-Os` (`.constprop`-клоны при ≥2 вызовах) — нет. Так был сломан `tsc_djb2` (починен), `_tsc_str_eq` уже был корректен.

Тесты: `14-stdlib/embedded/hashmap*` 7 (вкл. delete-cluster, string-value), `staticmap*` 2, `err-` 6, `allocator-static` 12 (+ string-set-get, mutators, uncomparable-key). Прогоны: 14-stdlib 337, 16-tooling 62, 08-collections 260, 13-build 205.

## §31. #369+#370+#371 — extends Error вне throws + Arc value-slot + message-arg borrow-контракт (9368ed67, 307059cf)

### #369 — ownership для любого `extends Error`

- **Критерий**: `isThrowsClass = !!throwsInfo || superClass === 'Error'` в `_classEntry` (top-level/class.ts) — вся `_base.message`-механика (`_free`, member-роутинг `e.message` → `e._base.message`, retain-каскад) работает без throws-регистрации. Буквальный `extends Foo`-сценарий недостижим: E416 запрещает не-Error базы — поэтому `_getStringFields` остаётся одноуровневым by design.
- **Синтез `X_new(String msg)`** для ctor-less `extends Error`: pre-scan `_ctorCallClasses` (Set в codegen.ts, наполняется в `_walkThrows` по `new X(...)` call-sites с ≥1 аргументом) → условие синтеза `throwsInfo?.needsNew || ctx._ctorCallClasses.has(name)` (program.ts). Без него аргумент сообщения молча дропался `{0}`-инициализатором. Zero-arg `new X()` → brace-литерал `{0}` (message = NULL string, безопасен для release) — вызов `X_new()` без аргументов был бы невалидным C (new-expr.ts).
- **#371 закрыт** (см. ниже): `const e = new ErrClass("a"+"b")` — borrow-контракт message-аргумента вместо steal.

### #371 — message-аргумент конструктора = borrow (retain в слоте)

**Контракт**: параметр `msg` конструктора Error-наследника — заём; слот `_base.message` владеет своей ссылкой и делает `tsc_string_retain` при записи. Зеркалит обычные String-поля класса (`this.name = msg` через assign-машину). Кол-сайты дают borrow: heap-rvalue → `_arg_N` temp + release (argsToC), переменная → напрямую, retain компенсируется её собственным release.

- **Синтез `X_new`** (top-level/class.ts): безусловный `tsc_string_retain(s._base.message)` после присвоения — безопасен, т.к. `argsToC` ГАРАНТИРУЕТ материализацию heap-rvalue в temp+release для `new X(...)`-кол-сайтов; borrow-var не трогает rc источника.
- **`super(msg)`** (calls/call-dispatch.ts): критерий rhsIsBorrow (Ident/Member/Index/Ternary — как assign.ts для String `=`) → `(self._base.message = msg, tsc_string_retain(self._base.message))`; rvalue (`super("a"+"b")`) — steal без retain (float rvalue не имеет парного release на кол-сайте).
- **throw Result-путь** (stmt/control-flow.ts, `needErrVar = liveSlots || msgTmp`): heap-msg → материализация `String _arg_N` + `X_new(_arg_N)` + `tsc_string_release(_arg_N)` до `_result`/`return`. Plain `TscError`-литерал (`throw new Error(...)`) — исключение: steal, никто не релизит (без изменений).
- **throw in-try** (обе ветки isThrowNew): `ctx._flushPostStmtCleanups(lines)` после `_err_N = X_new(...)` — раньше pending-release дропался в чужой стейтмент (скрытый UAF: чтение после release) или терялся; плюс `X_free(&_err_N)` после catch-веток (retain делает `_err_N` полноценным владельцем; `_ensureClassFree` перед вызовом — lazy-эмиссия).
- **async throw** (async/async-stmt.ts `_emitAsyncThrowStmt`): `_selfE(s.value, { pre, post })` + emit post-строк — divert-ветка между marker и divert, прямая ветка после `self->_result = ...`. Раньше post-релизы вообще дропались (`_selfE` изолировал буфер, `out.post` не передавался).
- **Готча**: типографские кавычки в правках — tsc падает с TS1128 непонятно где; smart quotes `'...'` в коде = ошибка.
- **Тесты** (все [R] с баланс-зондами `tsc_debug_live_strings`): `07-classes/inheritance/extends-error-nonthrows-msg-concat` (double-free репро), `super-msg-borrow-var` (borrow-var UAF), `extends-error-nonthrows-msg-var` (borrow-var в synth X_new), `09-errors/cleanup/throw-msg-concat-arg` (throw Result), `try-throw-msg-concat` (in-try). async покрыт `mx-async-throw-new-from-catch`. Регенерировано ~91 expected.c (сигнатура: retain в X_new; throw-пути + materialize/release; сдвиг нумерации temp'ов).

### #370 — Arc в value-слоте Result: extraction = move

**Дизайн**: ссылка `Arc<T>` в value-слоте одна; extraction `.value` уносит её без retain (симметрично String-copy). retain/release-пара отвергнута: лишний динамический счётчик ради видимой симметрии.

- **Детектор**: `_arcValueSlotInner(ctx, valType)` (types/helpers.ts) — regex `^(\w+) \*$` + `ctx.classes.has(m[1])`. Однозначно: `Ref<T>`/`Mut<T>` резолвятся в квалифицированные формы (`const T *`), голый `T *` = Arc.
- **5 точек** (match.ts ×3, vardecl.ts ×2): try-extraction и try-без-catch — `Node *a = _res_0.value;` без const, `ctx.define({isPointer: true, isArc: true, derefType})` → `->`-роутинг; `?`-поза VarDecl и auto-propagate — переменная на уровне блока → `_registerCleanup(tsc_arc_release(...))`; dropped-поза — `droppedValueRelease` после String-ветки: `if (_res_0.ok) { tsc_arc_release(_res_0.value); }`.
- **Готча cleanup-скоупа**: переменная, объявленная внутри `if (res.ok) {}`, НЕ может использовать `_registerCleanup` — фрейм внешнего блока → release эмитился бы вне scope (`'a' undeclared`). Решение: ручной эмит `tsc_arc_release(a)` при любом выходе из happy-блока (#372 — реестр живых Arc'ов, см. §32); хвостовая release — только при возможности fallthrough.
- **Зонд**: `tsc_debug_live_arcs()` (runtime.h) — зеркало `tsc_debug_live_strings`: `static uint32_t _tsc_live_arcs`, ++ в `_tsc_arc_alloc`, −− при финальном free в `tsc_arc_release`/`tsc_weak_release`.
- **Тесты**: `09-errors/cleanup/arc-value-slot{,-dropped,-propagate}` — все [R] с балансом `before/after=0` (native-printf зонды; см. §28 — только statement-поза).

### Тест-механика (обе ишью)

- Фрагментные expected.c ([F]) требуют `int main(void) { TSC_INIT(); return 0; }` заглушку — раннер компилирует фрагмент целиком.
- Синтезированный `X_new` эмитится ОДНОЙ строкой (`static PingErr PingErr_new(String msg) { PingErr s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }` — с #371 retain) — expected.c пишется под фактический формат эмиттера, не под «красивый» многострочный.

## §32. #372 — ранние выходы из Arc-extraction happy-блока: реестр живых Arc'ов

**Рана**: extraction-поза эмитила `tsc_arc_release(a)` последней строкой синтетического `if (_res_N.ok) {}`-блока — любой ранний выход (`return`/`throw`/`break`/`continue`/пропагация вложенного throws-вызова) обходил release → heap-утечка (`tsc_debug_live_arcs()` = 1). Блок имеет `ctx.pushScope()`, но НЕ cleanup-фрейм — `_registerCleanup` невозможен (release попал бы во внешний блок, `'a' undeclared`), потому ручной хвост.

**Механика** (зеркало `_resultSlotStack`/`_emitLiveSlotFrees` #354):

- `ctx._arcLocalStack: string[]` (codegen.ts) — push(varName) в match.ts в ОБОИХ extraction-позах (try-без-catch + try-with-catch) до эмита restStmts, pop после. Хвостовая release — только при возможности fallthrough: `_stmtTerminates(last)` (Return/Throw/Break/Continue; Block→последний; If→обе ветки) — иначе мёртвый код после безусловного выхода.
- `ctx._emitArcLocalReleases(lines, I)` — LIFO-release всего стека. Вызовы: Return (goto-путь после записи `_result`; pending-путь после temp-материализации; else-ветка), Throw (обе needErrVar-ветки; `needErrVar = liveSlots || msgTmp || arcStack.length`), Break/Continue (все 3 формы: labeled/async/plain + inline if-consequent), `_emitPropagateOnFail`, `return throwsFunc()` auto-propagate, bare `const v = throwsF()` (vardecl.ts), `?`-поза (emitPropagateVarDecl — обе inline-формы расширены условием стека до блочной).
- **UAF-порядок**: flush строго ПОСЛЕ последнего чтения из Arc — `return a.value` материализуется в `_ret_N` до release (условие pending-пути расширено `|| _arcLocalStack.length > 0` — try-без-catch не пушит `_resultSlotStack`, без этого temp бы не форсился); `throw new E(a.msg)` — `_thrown_N`/`_arg_N` до release (needErrVar-форс).
- **Break-дискриминация**: `ctx._switchLoopDepths` — снапшот `_loopDepth` на входе в switch; bare `break` внутри switch-кейса НЕ флашает (`_loopDepth <= top` — break адресует switch; флаш дал бы double release на fallthrough-пути), вне switch (цикл/метка) — флашает. labeled break всегда цикл (Labeled-хендлер эмитит label_break только для While/For/ForOf) — всегда флаш.
- `return a` (Ident): `_emitRetainIfNeeded` даёт retain → flush release → баланс, вызов получает единственную ссылку.

**Границы** (обновлено 2026-12-06, развилка в §33/#374/#375): async-If теперь эмитится честно через SM-диспетчер (#374(a), await-в-ветви — E415 #374(b)); extraction-Arc в async в корпусе не встречается; `throw a.err` закрыт (#375: retain-copy + flush, механика в §33); реалистичный borrow-путь `throw new E(a.msg)` покрыт этим же механизмом и зелёный (gcc after=0).

**Тесты**: `09-errors/cleanup/arc-value-slot-early-{return,throw,break}` [R] — зонды `tsc_debug_live_arcs()` before/after=0; return-кейс покрывает обе позы (`return 0` early + `return a.value` move-through-read), break-кейс — цикл с fallthrough-итерацией.


## §33. #374/#375 — if в async + throw ошибки из Arc (a/b + #375 закрыты 2026-12-06; c/d закрыты 2026-12-06)

Выросло из «границ» §32 (follow-up #372). Ответ на вопрос «допустим ли `throw a.err`»: компилятор принимает молча → invalid C (#375). Реалистичный путь `throw new E(a.msg)` работает и покрыт.

### #374 — if в теле async не имел эмиссии (a+b закрыты)

**Рана**: `_emitAsyncStmt` не имел `case 'If'` — If проваливался в sync `visitStmt`. Вложенные `return <val>` → голый `return 0;` в void poll (invalid C); throw/break/continue → goto мимо SM-протокола; вложенный try — вообще мимо async-эмиттера. Сканер `_collectAwaitStates` при этом ходил внутрь If и резервировал await-слоты — scan/emission рассинхрон. В корпусе ни одного зелёного if-в-async не было (все cases — if-в-catch/if-в-sync), потому тихо.

**Фикс** (`async-stmt.ts`):
- `case 'If'` в `_emitAsyncStmt`: ветви через `_emitAsyncStmtList` (SM-протокол выхода), terminated save/restore как в `_emitAsyncWhile` (обе ветви завершают → весь if terminating, код после — мёртвый).
- Guard `_containsAwaitHost` + `_childStmtsOf`: прямой await-хост (VarDecl/VarDestructArr init=Await, ExprStmt Await, ForOf-await) на любой глубине ветви → E415 «hoist it above the branch». После lift-фазы вложенные в выражения await'ы уже подняты над if — E415 ловит только то, что деградировало бы в вызов несуществующего символа.
- async-If НЕ делает opt-narrowing (`X | null`): эмитит эквивалентный `has_value ? x.value : <null>`-тернарник — семантика sync-эмиссии, другой C-формат (осознанное решение, не баг).

**Goldens**: 26 expected.c — braced-формат однострочных if в async-циклах (было `if (v == 42) goto for_1_end;`, стало блок с фигурными — семантика идентична) + 3 (io/read-line, io/read-line-eof, net/socket-readline) — narrowing-тернарник. Run-шаги (expected.out) подтвердили эквивалентность.

**Остатки #374 — закрыты (c)/(d) 2026-12-06**, см. §34.

### #375 — error-класс как value-поле + `throw a.err` (закрыт 2026-12-06)

### #375 — error-класс как value-поле + `throw a.err` (закрыт 2026-12-06)

Две независимые раны, обе закрыты.

**Рана 1 — typedef ordering.** Node с value-полем `AppError err` эмитился раньше AppError-typedef (порядок исходников) = поле над незавершённым типом, невалидный C. E129 ловит только циклы, не «обратный порядок».

**Механика** (codegen.ts + class.ts + program.ts):
- `_classDefBlocks: Map<cname, string[]>` — блок определения класса (`struct X {...};` / `typedef struct {...} X;` + синтез `_new` ctor-less throws-класса + хвостовые строки) регистрируется отложенным; в typedefs-sink пушится плейсхолдер `` `\u0000${cname}` `` (NUL-символ + имя). Прямой `ctx.typedefs.push` вместо addTop — поэтому `_lastAddedToTypedefs` выставляется руками (иначе следующая addTop('') проглатывается и байт-идентичность ломается).
- `_resolveClassDefBlocks()` — ПЕРВЫЙ стейтмент `emit()`, до `_scanPreTop`: плейсхолдер `\u0000Name` дал бы false-positive на `\bName\b` в fwd-скане.
- Порядок — стабильный Kahn по `ctx._valueEdges` (E129-граф, `adj` из прескана program.ts, dependent→deps; рёбра с именами вне blocks фильтруются). Подстановка слот-в-слот: j-й плейсхолдер ← блок order[j]; при валидном порядке исходников перестановка тождественна → вывод байт-в-байт прежний (полный корпус подтвердил: 0 golden-диффов).
- Синтез `_new` и константное поле (`static const ...` для enum-like) едут в блоке структуры — ссылаются на тип, должны переставляться вместе. `#` для многих синтетик (opt_X, макросы массивов) остаётся на старых местах — рёбер к ним в E129-графе нет, порядок лексичен, вне scope.

**Рана 2 — throw-not-new borrow.** `throw a.err` битово копировал ошибку из живого владельца (Arc-поле, поле объекта, элемент массива): Result и владелец шарят `message` → double-release (Result_free + owner cleanup); ранний выход проскакивал мимо flush extraction-слотов/Arc'ов (утечка); multi-throw писал struct в enum-слот юниона = невалидный C.

**Механика** (control-flow.ts, ветка throw-not-New):
- `isBorrow = Member | Index`: `X _thrown_N = <expr>; tsc_string_retain(_thrown_N._base.message);` (для голого Error — `.message`) → `_emitLiveSlotFrees` + `_emitArcLocalReleases` → `_emitFuncCleanup` → Result write. Контракт #372 дословно.
- multi-throw (`throwsNames.length > 1`): ВСЕГДА tagged temp `_ErrUnion_K _thrown_N = {.tag=_Err_X, ._i = errC};` класс не из throwsNames → E415 (инференс `ctx.inferType(val)`, фолбэк TscError); retain+flush только при borrow.
- Ident не тронут: алиас catch-payload (`const t = e; throw t`) шарит message слота — добавленный release дал бы double-release (см. mx-sync-rethrow-alias; alias-tracking #354 — отдельная фаза). Задокументированная граница: slot-leak семантика Ident-ретроу сохранена.
- Побочно вскрыто (NOT fixed, пин #372): throw (new И member) внутри extraction-позы (`if (_res_N.ok)`-блок) обходит локальный catch и улетает из функции — золотой arc-value-slot-early-throw пинует именно это (`before=0/too big/2/after=0`, без `-1`). throw-arc-field/expected.out приведён к той же семантике (убрал `-1`). Кандидат на follow-up issue.
- Прочие границы: single-error не-borrow путь не проверяет класс против throwsNames (нет E415); `throw fn()` (Call-rvalue) при живых Arc'ах не материализуется (утечка, не UAF).

**Тесты**: `09-errors/cleanup/err-class-value-field-order` [F] (рана 1: Node раньше AppError), `09-errors/cleanup/throw-arc-field` [R] gcc (рана 2: `after=0 safter=0`, throw из Arc-поля). Регенерированы: throw-arc-field/expected.c (retain-copy эмиссия), mx-sync-rethrow-array-elem/expected.c (Index-borrow: старый golden утекал слот — теперь retain + Result_free слота).

## §34. #374(c)(d) — sync-throws-вызов в async + new Arc/@heap в async (закрыты 2026-12-06)

### #374(c) — sync-вызов throws-функции в теле async

**Рана**: такой вызов не принадлежал ни машине await (не await), ни sync-провалу (`ctx.visitStmt` из `_emitAsyncRegStmt`). Три проявления: (1) присваивающая поза в try → false-E415 «Assigning the result…» (sync-проверка не знает про try); (2) VarDecl-поза + использование → «cannot use Result as a value» (поле типизировано всем Result); (3) самая тихая — VarDecl без использования рядом: `self->a = make_i32(self->tag);` — весь Result-структ в слот значения, `.ok` не проверен, catch-арм try не эмитился вовсе (tryCanFail не учитывал).

**Фикс**:
- `async-stmt.ts` — `_emitAsyncSyncThrowsCall` вызывается ПЕРВЫМ в `_emitAsyncRegStmt` (единая воронка: top-level, ветви if через generic-провал, catch-армы). Три позы: VarDecl-init-Call, ExprStmt-Assign `=` Ident-LHS, bare ExprStmt-Call — Ident-callee + `sym._isThrowsFunc`. Эмиссия: pre-lines → `Result_… _res_N = call;` → маршрут ошибки → извлечение value.
- Маршрут в try: маркер `__TSC_ASYNC_CALLDIVERT_${K}_${N}__` в новый реестр `ctx._asyncCallDivertSites` (пласмба codegen.ts, init в async-emit.ts рядом с `_asyncThrowSites`). Try-эмиттер: потребление по k===K; `tryCanFail` теперь `|| callSites.length > 0`; вывод класса localSlot-слота — errCls call-сайта в цепочке (typed catch → thrown-New → join errCls → **callee errCls** → throwsKey фн); rewrite маркера в УСЛОВНЫЙ move: `if (!_res_N.ok) { <slotRes> = (<slotType>){.ok=false, .error=_res_N.error}; goto _catch_K; }` — у вызова есть happy-путь, безусловный move throw-шаблона был бы багом.
- Маршрут вне try: mirror `_emitAsyncThrowStmt` — `self->_result = (resultCType){.ok=false,.error=_res_N.error}` + `_emitLiveSlotFrees` + goto _cleanup / done+return. Контракты: non-throws фн → E415; errCls ≠ throwsKey → E415 (конверсия ошибок в async не поддержана); union-error callee (`_resultErrTypes.length !== 1`) → E415.
- Извлечение: promoted → `self->a = _res_N.value;` + define (isPointer для `*`-типов — arrow-доступ); локальная → `const int32_t a = _res_N.value;`; assign-поза → LHS через `_selfE` (self-подстановка) + String-release старого; bare → `droppedValueRelease` (экспортирована из match.ts) на happy-пути. Value = move (цель — единственный владелец; `Result_free` value-часть не трогает), `_res_N` не флашится нигде (union-дисциплина).
- `scan.ts`: VarDecl без typeAnn с init Call→throwsFunc → поле = `_resultValueType` (void → поля нет вовсе). Без этого `promotedTypes` отдавал бы Result-тип и поздние использования E415-ились.

**Границы**: throws-методы (`obj.m()`) в async сохраняют sync-E415 (sync-parity `_findThrowsFuncCall`); конверсия классов ошибок и union-errors — E415; глубоко вложенные позы внутри sync-циклов идут sync-путём (до-существующий шов).

**Тесты**: 10-async/async-fn/sync-throws-{vardecl-in-try, after-await-slot, propagate, assign-in-try, promoted-field} [R gcc] + {no-handling, class-mismatch} [E E415].

### #374(d) — `new` Arc/@heap-класса в теле async

**Рана**: промоученная VarDecl `let n: Arc<T> = new T()` шла generic-путём `_emitAsyncRegStmt` → `ctx._selfE(init)` давал `(Node *){0}` — нулевой указатель без tsc_arc_alloc; dot-доступ вместо arrow (isPointer не ставился); `_cleanup` ничего не релизил; `return n` → double release.

**Фикс** (async-stmt.ts + async-emit.ts + codegen.ts + dispatch.ts):
- SelfCtx: `arcFields: {name, freeFn|null}[]`, `heapFields: {name, cname}[]` — late-discovery при эмиссии poll-тела; каждый push ставит `hasCleanup = true` → последующие ранние выходы идут через `goto _cleanup`.
- VarDecl-ветка: arcInner (обе позы аннотации) → `tsc_arc_alloc` + `_emitAsyncArcFieldInits` (полевые дефолты `ptr->f = …`) + define isPointer/isArc + `_registerAsyncArc` (freeFn через `_getStringFields`/`_ensureClassFree`). @heap New → pre-lines (malloc+ctor temp) + `self->h = tmp;` + `_ensureClassFree` (#394 Ф3: было `_ensureHeapDestructor`) + heapFields.
- `_cleanup`: NULL-guarded `X_free + tsc_arc_release` / `X_free + tsc_free` (#394 Ф3: было `X_destructor + tsc_free`) — НЕ NULL-safe, state стартует zeroed.
- Move-out: `_nullOutMovedAsyncField` (`self->rn = NULL;` для Ident поля arc/heap) вызывается из ОБОИХ Return-хендлеров (`_emitAsyncStmt` ~930 и `_emitAsyncRegStmt`).
- dispatch.ts: `_heapBaseName(ctx, name)` — heap-Member ветки рендерили `node.object.name` RAW мимо self-подстановки; теперь `promoted.has(name) ? self->name : name`.

**Границы** (закреплены тестами): Arc/@heap параметры async-фн не освобождаются (callee не владеет); await-источники — контракт слота await, не `_cleanup` (arc-new-return-move: `arcs1=1` — caller владеет перемещённой ссылкой).

**Тесты**: 10-async/async-ownership/{arc-new-promoted [R gcc 0/7/0], arc-new-return-move [R gcc 0/5/1], heap-new-promoted [R gcc 7]}.

## §35. #356(п.1-2)+#357 — multi-field throws-ctor + наследуемое покрытие throws + sync try/catch goto-модель (6908fd61 + 2026-12-06)

### #356 п.1 — multi-field throws-конструкторы

- **Synth-ctor** (class.ts): инициализирует ВСЕ поля throws-класса (не только `_base.message`) — по `_synthCtorParams` (ClassMeta), поле `stack` исключено из параметров. Хвостовые опциональные поля zero-filled (`_zeroForCType`) на кол-сайте, дефолт для `msg` при нуле строковых аргументов — `STR_LIT("")`.
- **Throw-эмиссия** (control-flow.ts): общий хелпер `_throwNewArgsToC` — используется и throws-веткой Throw (байт-идентично старой), и sync-try путём. Арность аргументов против synth-params → E415. String-арги — borrow + retain по контракту §31/#371 (`_arg_N` temp + release), TscError-литералы — steal без парного release.
- **Готча**: `extends-error-nonthrows-synth-new` / `super-msg` / `extra-fields` — goldens с user-ctor классами через новую модель: классы с user-ctor НЕ попадают в `_ctorlessClasses`, их `new X(...)` идёт обычным путём (ctor-тело обязано выполниться).

### #357 — sync try/catch в non-throws фн + new X(args) без регистрации

**Рана**: try-тело тихо дропалось / catch становился безусловным; `new UnregisteredError(args)` → `{0}` с потерей аргументов.

**Goto-модель** (control-flow.ts, TryCatch final else-ветка):
- `ctx._syncTryInfo` (codegen.ts) — активно на время эмиссии try-тела (сохранение/восстановление в emitFuncBody — вложенная фн покидает try). Arms: `{label, varName, ctype, typeAnn, param}`; слот `_caught_<try>_<arm>` объявлен ПЕРЕД телом.
- Throw-site (`ctx._syncTryInfo` жив; условие `!ctx._throwsCtx` снято и не-New payload'ы добавлены #436 — см. §88): статическая диспетчеризация по имени класса (нормализация `Error`↔`TscError`), запись в слот arm + `goto _catch_<try>_<arm>`. Нет подходящего arm → E415 в non-throws фн (тест err-sync-throw-no-matching-arm); в throws-фн — провал в propagation (#436). Arm без параметра — temp `_thrown_N` + immediate free. Arm-слот free в конце arm (TscError steal-form без free).
- Мёртвый код после top-level Throw тела — пропускается (`unreachable`-флаг); `goto _catch_end_N` только на fallthrough. finally — после end-метки, обе траектории.
- Union catch-тип в non-throws try → E415 (нужен тег, которого нет).

**Регистрация** (program.ts): pre-scan `_ctorlessClasses` — Set классов БЕЗ user-ctor; только они авто-регистрируются как throws-классы по (a) sync `throw new X(args)`, (b) `Promise.reject(new X(...))` (Member-калли: свойство в `prop`, не `name` — готча AST). Классы с user-ctor сохраняют ordinary-эмиссию.

**dispatch.ts**: alias-путь Member — ранний return `${alias}.${prop}` для `sym.ctype === 'TscError'` (`catch (e: Error)` биндит сам TscError; TscError нет в `ctx.classes` → isOwnField falsy → `_base`-хоп давал `e._base.message` на структуре без `_base`).

**Границы**: pool-ветка try (`_hasPoolNew`) осталась на старой inline-модели — документированное ограничение.

**Тесты**: 09-errors/try-catch/sync-throw-{catch-basic, multi-arm, new-error, in-if, finally-both-paths} [R], err-sync-throw-no-matching-arm [E]; throws/multi-field-{ctor, no-message, partial-args} [R] + err-multi-field-arity [E]; throw/err-new-no-ctor-args [E].

### #356 п.2 — наследуемое покрытие throws (upcast к Error)

**Рана**: покрытие throws/throw/catch матчилось только по точному имени — `throws Error` + `throw new MyErr(...)`, `catch (e: Error)` против подкласса, union `throws A | Error` с plain-Error и апкастом — всё падало или молча портило C.

- **Ядро** (control-flow.ts): `_coversErrClass(ctx, site, errClass)` — иерархический матчинг (вся плоская модель: любой throws-класс есть подкласс Error); `_upcastReleases(ctx, errClass, varC)` — release-строки для String-полей сверх `_base.message`; `null` = owned composite (Array_/Map_/value-класс/Arc) → E415 «would drop its owned fields» / «in catch would leak them».
- **Propagate** (`_wrapErrForCaller`): callee-класс покрывается site'ом → апкаст: single `.error = errExpr._base`, union `(_ErrUnion_K){.tag=_Err_TscError, ._<idx> = base}`; plain `throw new Error` в union — тег `_Err_TscError`.
- **Throw-not-new**: `actualC` — нормализация IIFE над `ctx.inferType` (`'Error'`↔`'TscError'` — готча: inferType отдаёт source-имя). Три режима по владению источником: **fresh/move** (New, owned local с `_suppressCleanupFor`, fresh expr) — материализация `X _up_N = ctor/errC;` + rels; **borrow** (Member/Index) — `TscError up = errC._base; tsc_string_retain(up.message);` + funcCleanup владельца; **alias** (catch-param re-throw) — плоский срез `errC._base` без retain (консервативный slot-leak, документированная граница).
- **Catch base-arm** (match.ts): `isBaseArm` (TscError при callee-классах без TscError) — bind `baseBindExpr()` (single: `res.error._base`; union: тернарная цепочка по тегу), закрывает цепочку простым `else`, arm'ы после — deadAfterBase skip (TS catch-порядок). `msgOwned` на arm: слот получил ctor-retained message → arm-end `tsc_string_release(slot.message)` (STR_LIT-литералы — no-op, `_refcount = NULL`, безопасно).
- **Sync try**: `_emitSyncTryThrow` матчит arm'ы через `_coversErrClass`; апкаст-ветка: `MyErr _up_N = ctor; release argTmps; rels; slot = _up_N._base; msgOwned`. Pool-ветка try: borrow-bind `_alias: errVar._base` без E415 (весь struct жив в `_err_N` до конца catch).
- **Готча emit-порядка**: emit-callback `_wrapErrForCaller` срабатывает ВО ВРЕМЯ оценки аргументов — пуш release-строк из него кладёт их ДО guard-строки `if (!ok)` → happy-path UB. Паттерн: `const rels: string[] = []` в callback → `p('if (!ok) {')` → rels → return, принудительная block-form (`_hasBlock ||= rels.length > 0`). Сайты: control-flow ~446/~590, dispatch ~1066, match ~287/~586 (vardecl проверен — guard уже раньше).
- **dispatch.ts Ident**: `sym?._alias` — catch-arm биндинг подменяет голое имя на хранилище (payload-слот или `._base`-срез); без этого `er` в re-throw не существовал в C.
- **Попутно закрытые старые дыры**: union + plain `throw new Error` (обе ветки New/not-New — exact idx считался по 'Error' и не совпадал с нормализованными именами); isBorrow retain-suffix ветвился по `throwsNames[idx] === 'Error'` (никогда true → невалидный `._base.message` на TscError-слотах); single-isBorrow писал слот типом throwsNames[0] без учёта 'Error'.
- **Границы**: async union throws — см. §36; alias re-throw без retain — раз/double-free невозможен (slice без владельца), но refcount message может остаться +1 при переприсвоении слота — сознательная консервативность.
- **Тесты**: 09-errors/throws-upcast/ — 16 кейсов: 12 [R] (propagate-callee-subclass, throw-new-subclass, throw-owned-local, throw-borrowed-member, throw-subclass-into-union, throw-plain-error-union, catch-base-{single,multiarm,sync-try}, mixed-throws-base-arm, rethrow-alias-upcast, no-message-subclass-empty) + 4 [E] (err-downcast-throw, err-foreign-class-throw, err-owned-fields-upcast, err-sync-try-owned-fields). 09-errors = 156, полный фазовый прогон (16 фаз) зелёный, typecheck чистый.

## §36. #356 п.3 — async union throws: ErrA | ErrB в state machine (2026-12-06)

**Рана**: `async fn throws ErrA | ErrB` и любой union-callee — E415 «машина слотов одно-классовая»; multi-clause async catch молча отбрасывал arm'ы после первого; неперехваченный класс в async-try глотался.

- **Модель** — как sync: errKey = `throwsNames.join('_')`; multi (N>1) → `_ErrTag_<key>` + `_ErrUnion_<key>` + `Result_<V>_<key>` через `emitThrowsResultTypedef`. Async-функции: `async-emit.ts` флаттентит `throwsTypes` (Error→TscError) в `throwsNames`, кладёт в `_asyncFuncs`/`_selfCtx`.
- **Хелперы** (async-stmt.ts, переиспользуются всеми маршрутами): `_errNamesOf(sub)`; `_coversAll(dst, src)` — точное членство; `_repackErrFor(srcNames, payload, dstNames)` — single→single plain, single→union `{.tag, ._i}`, union→union plain iff тот же key, иначе `null`; `_thrownClassOf(ctx, value)` — New-name (Error→TscError) или inferType.
- **Слоты try**: собранные классы (awaitMeta subs + throwSites errCls + callSites errNames, fallback catch-param → sctx.throwsNames). Один класс — прежний bind/single-режим; несколько — union-слот `Result_void_<key> _try_err_K`; порядок классов = порядок throws функции, если собранные ⊆ throws (максимум plain-move'ов), иначе порядок обнаружения.
- **Переписывание сайтов**: union-режим переписывает КАЖДЫЙ throws-site repack'ом в union-слот; callSites несут `errNames[]` (не один errCls); throwSites — errCls; неизвестный класс throw в union-слот — E415 (раньше невалидный C).
- **Catch-эмиссия**: multi-arm — `if/else if` по `.error.tag`, wildcard — `if (1)`; unmatched-блок после цепочки — propagate: single-класс берёт конкретный `._i`-арм слота, несколько — union-move; E415 если fn не throws/не покрывает. Дубликат-класс: первый arm побеждает (TS-порядок), все валидируются.
- **Расхождение с sync (документировано)**: async partial-catch ПРОПАГИРУЕТ неперехваченные классы (TS-семантика), sync — молча глотает. Async-базового `catch (e: Error)`-arm'а нет — только точное членство → E415.
- **Autoprop/throw вне try/spawn-join**: покрытие `_coversAll(dstNames, srcNames)`, payload `_repackErrFor(...)` с E415-null.
- **VarDestructArr**: value-идентификатор из `sub.innerResultCType ?? resultCType.slice(7, lastIndexOf('_'))` — union-key содержит `_`, старый `slice(7, indexOf('_'))` резал по первому.
- **currentFuncName**: async-эмиттер теперь ставит `ctx.currentFuncName = name` вокруг `_buildAsyncPoll` (save/restore как func.ts) — иначе все async-диагностики печатали `'<function>'`.
- **Тесты**: 10-async/throws-union/ — 9 кейсов: 6 [R] (multi-arm-catch, duplicate-catch-clause, direct-throw-union-try, sync-throws-in-union-try, partial-coverage-propagate, finally-propagate) + 3 [E] (err-partial-no-throws, err-uncovered-by-throws, err-catch-not-thrown). Фазы 09/10/11 зелёные (156/134/51).

## §37. #358 — spawn в async: capture полей state-frame в env worker'а (2026-12-06)

**Рана**: `_emitSpawnBlock` вызывается из `_scanAsyncBody` в scan-фазе, когда реальный scope пуст → `_collectFreeVars` через `ctx.lookup` ничего не находил → env пустой `{}`, воркер эмитил bare-имена (undeclared identifier BAD-C + неверный форматтер console). Глобалы случайно работали (`_promotedGlobal` → прямой file-scope доступ). `extraPollParams` — мёртвая machinery: добавляла free-var'ы в сигнатуру poll, но ни один вызов их не передавал → любой непустой набор = BAD-C; выжила только потому, что freeVars всегда был пуст.

- **Capture**: `_collectFreeVars` (emit-helpers.ts) при Ident сначала смотрит `ctx._preScanTypes` (жива только в scan-фазе async; проверка ПЕРВОЙ — одноимённый внешний sym не затенит собственное поле async-fn) → `{name, ctype, selfField: true}`; иначе прежний `lookup`. `SpawnInfo.freeVars` расширен `selfField`.
- **Call-site async** (async-stmt.ts spawn VarDecl): `envRef->name = self->name` для selfField-захватов. Sync-call-site не тронут (там bare-имена валидны).
- **Inlined-консты** (`const n = 41`): НЕ капчурятся (нет поля в state-структуре — `self->n` не существует) и не попадают в preScanTypes; воркер резолвит их в литералы через транзиентный `ctx._selfCtx = {inlined, …}` на время pre-emission в scan.ts (реальный selfCtx строится после scan).
- **String-владение**: `_captureOwnershipLines(ctx, envExpr, freeVars, 'retain'|'release')` — пути String-полей value-класса (`''`, `f`, `a.b`); retain на call-site (sync emit-helpers + async async-stmt), release где env умирает: конец не-throws worker'а, оба выхода (error/happy) throws-join'а. Баланс: copy-retain / env-death-release / parent-release на scope-end или SM-teardown. `console.log(ident)` String не релизит (только heap-init темпы) — retain безопасен.
- **E418 non-const указатели**: `T *` где T — известный класс (Arc/@heap/Mut) → E418 на границе spawn по ctype — закрывает и async scan-фазу (sym-lookup недоступен, старая Arc-проверка молчала), и sync @heap/Mut (молча dangling раньше). `const T *` (Ref) — прежний E021.
- **Удалено**: `extraPollParams` целиком (scan.ts Populate, async-emit.ts сигнатура poll, codegen.ts SelfCtx) — поведение не изменилось (всегда пустой).
- **Тесты**: 10-async/spawn-capture/ — 8 кейсов: 7 [R] (local-i32, local-string, param-i32, param-string, global-still-direct, throws-capture-string, class-string-field) + 1 [E] (err-pointer-capture E418); 11-concurrency/threads/spawn-capture-local-string [R]. Фазы зелёные: 04=137, 06=140, 07=64, 08=260, 09=156, 10=151, 11=52.

## §38. #359 п.3 — E130: unknown class member на чтении/присваивании (2026-12-06)

**Рана (#355 п.8 разведка):** доступ к члену на значении со статически известным классом эмитился молча — `a.next = a` / `a.next!.value` при `class Node { value: i32 }` давали C с «no member named next» без диагностики.

**Механика:**
- Helper в emit-helpers.ts: `_classMemberKnown(ctx, clsName, prop)` — walk по superClass-цепочке (cycle guard): own fields/methods/tagField/members; `TscError`/`Error` (не в реестре) → только `message`; **класс вне реестра → true** (E130 не даёт ложных срабатываний на builtin'ах). `_checkClassMember` бросает E130 + did-you-mean (Levenshtein ≤ 2 по полям/tag) через `opts.help`.
- **Точки проверки** (все маршруты member-эмиссии, dispatch.ts Member-кейс + assign.ts): closure-env слот, catch-alias (`TscError` отдельно), `@heap` sym-флаг и `X *`-ветка (обе ранние return с `->`), pool `opt_ref` (`p.value->prop` при не-поле), `!sym` inferred-`->`, финальный dot/arrow-fallback (нормализация ctype: strip ` *`), member-assign в assign.ts (после readonly-чека).
- **Попутный фикс:** `errorCode`/`warnCode` в codegen.ts теперь подставляют `params` в `help`-строки реестра (раньше только `message` — E130 печатал бы `{name}` литералом; lookupDiagnostic-путь в diagnostics.ts:2085 подставлял всегда — codegen расходился).
- Enum-доступ (`Color.BOGUS` → `Color_BOGUS` BAD-C) НЕ тронут — отдельная рана, не из #359.

**Тесты:** 07-classes/classes/err-unknown-member-{assign,read,assert-chain,heap-read,heap-assign,inherited} [E] — 6 кейсов; 07:64→70. Полная матрица (все 16 секций): зелёная, ложных срабатываний нет. Спека: 07-classes-ownership.md «Неизвестные члены класса (E130)», INDEX.

## §39. #359 п.2 — field-ownership: владение heap-значением в `X*`-поле @heap-класса (2026-12-06)

**Рана:** деструктор `@heap`-класса не каскадирует по указательным полям (`X | null` → `X*`), а `owner.field = new X()` / `= heapLocal` не регистрировал дроп-цель — детерминированная утечка (live_heap > 0 после scope).

**Механика (assign.ts → `_handleHeapFieldAssign`, codegen.ts):**
- Field-entry `{ name: "a->next", className, ownerSym, ownerName }` регистрируется в кадре `_heapVarStack` ВЛАДЕЛЬЦА (PoolVar расширен ownerSym/ownerName/entryMoved). Эмиссия — обратный порядок кадра → поля дропаются раньше владельца; null-guard на каждый хоп: `if (a->next != NULL && a->next->next != NULL) { X_destructor(...); tsc_free(...); }` (`_heapFieldGuard`) — эмиссия пер-хоп гардов устарела с #392 (каскад переехал в деструктор класса), после #394 Ф3 каскад живёт в `X_free`; регистрация field-entry нужна только для drop-on-overwrite/эскейпов.
- RHS-диспетчер: fresh `new X()` @heap → регистрация; heap-локаль → **move** с parity (E002/E003/W008), `_moved` + nullout `x = NULL;` через `_pushPostStmtCleanup` (let); RHS === корень пути (`a.next = a`) → только разрегистрация; прочее → без владения.
- Переприсваивание в тот же путь → drop старого значения ДО assign; присваивание в путь-префикс (`a = …`, `_unregisterOwnerFieldEntries` из assign.ts) и эскейп владельца (`return a` — marking `_moved` в обоих Return-хендлерах control-flow.ts; `b = a`) → разрегистрация/подавление (`ownerSym._moved || entryMoved`).
- **Консервативность:** регистрация только если entry владельца во ВНУТРЕННЕМ кадре (`_heapLocalFrameIdx(name, innermost=true)`); вложенные блоки/if/loop и условное присваивание → skip (утечка лучше ложного free).
- Путь распознаёт `_heapMemberPath`: NonNull-цепочки, Ident-root с `_isHeap` + `X *`, каждый хоп — non-computed Member с полем `X*` @heap-класса.

**Попутно 3 pre-existing бага:**
1. **Nullout-порядок move-присваивания** (`b = a` → `a = NULL; b = a;`): visitor `lines.push` до пуша assign-строки. Фикс — `_pushPostStmtCleanup` (флаш в ExprStmt control-flow.ts:356, vardecl, if/loop-arm'ах; идиом уже использовал method-dispatch.ts).
2. **False-E002 на heap decl-move** (`let b = a`): vardecl маркировал `_moved` ДО generic-хвоста, чей `exprToC(init)` сам триггерил E002. Фикс — self-contained ранний маршрут (`X *` + Ident + @heap): E002-чек → const-parity (E003/W008) → прямой emit → marking → nullout → return.
3. **Return-UAF** (`return a` heap-локали): указатель копировался в `_ret_N`, затем оригинал фрился. Фикс — `_retIsHeapLocal` в retIsOwnedIdent (оба Return-пути), marking до `_emitFuncCleanup`, прямой `return a;`.

**Runtime:** desktop-счётчик `_tsc_live_heap` + `tsc_debug_live_heap()` (tsc_malloc/tsc_free → inline-функции; embedded — прежние макросы; rc-блоки строк идут через `_tsc_xmalloc`, не считаются). **Готча тестов:** клинапы эмиссятся в КОНЦЕ блока — счётчик печатать в `main` после вызова `work()` (паттерн 09-errors/cleanup).

**Семантика для спеки:** `child.next = heapLocal` — MOVE (не alias: старый expected 14-stdlib/desktop-heap-recursive пинировал alias-модель, переписан под move). Циклы — только Arc/Weak. Тесты: 07-classes/classes/heap-field-* ×9; 07:70→79, всего 2470. Спека: 07-classes-ownership.md «Владение heap-значением в указательном поле», 09-cleanup.md (счётчик), INDEX (17).

## §40. #359 п.1 — nullable-поле юзер-класса → `X*` heap-indirection (2026-12-07)

**Рана:** поле `next: Node | null` не-@heap юзер-класса резолвилось в `opt_Node` (union-обёртка с value-членом `Node` по значению) — над незавершённым типом это невалидный C, а E129-цикл-детектор палил рекурсию как таковую (не только value-циклы). Итог: связные списки/деревья на стековых классах были невыразимы.

**Механика (codegen.ts + program.ts + class.ts + generics.ts):**
- **Строгий классификатор `_nullableUserClassFieldPtr(field)`** — единственная точка истины, используется в трёх местах (`_fieldTypeCType`, `_nullableClassFieldInfo`, `_ensureClassFree`): typeAnn = TypeUnion, ровно ОДИН non-null leaf, leaf = голый TypeRef БЕЗ typeArgs, имя — юзер-класс (не @heap/tuple/DU), найденный в `classes` ИЛИ в `_userClassPre`. Возвращает `${cname} *` (+`_ensureForwardDecl`) или null. СТРОГОСТЬ обязательна: `Weak<Node> | null` резолвится в тот же `Node *` — shape-тест по суффиксу `" *"` каскадил Node_free по Arc-классу (регрессия 04-ownership/weak-field, найдена полным прогоном фазы).
- **Peek-ДО-resolve:** `_fieldTypeCType` зовёт классификатор ПЕРВЫМ и на nullable-пути НЕ вызывает `resolveType` — side-effect резолва материализует `opt_X` typedef с value-членом, невалидный посреди Phase A (структура X ещё неполна). `opt_X` теперь возникает только из Phase-B позиций (локали/параметры) — к тому моменту структуры полны.
- **Pre-scan `_userClassPre`** (program.ts, до Phase A): Map<source name|cname, {cname, isHeap}> для не-generic классов — взаимная рекурсия (`A.b: B | null`, `B.a: A | null`, B объявлен ниже) видна ДО регистрации. Generic-классы не входят (mono-инстансы регистрируются позже, nullable-поле с typeArg уже отсеяно строгой формой).
- **Контракт владения** (assign.ts, `_nullableClassFieldInfo`): поле = NULL или владеет malloc-блоком. `= null` → dropOld + NULL; `= new X()` → `X *_heap_N` malloc + init + dropOld + assign (аллокатор static → E423); прочий RHS (в т.ч. локаль) → E422. Чтение — auto-arrow (`a.next->value`), `!= null` → `!= NULL` (OptChain/dispatch ранние ветки).
- **Free-каскад** (`_ensureClassFree`, class.ts): `if (self->f != NULL) { X_free(self->f); tsc_free(self->f); }`. Self/mutual in-progress inner (цикл ещё не закрыл `_classFreeFn`) → детерминированное имя `${innerName}_free` (функция гарантированно существует — nullable-поле само ресурс); mutual-цикл → forward-prototype `static void X_free(X *);` (implicit declaration = hard error C99+). DU-классы — nullable-поля per-tag через `nullableByTag` (поле каскадит только в кейсах своего тега).
- **Mono-generics** (generics.ts): typedef строится по fieldCopies через `ctx._fieldTypeCType` (копии полей с `_fctype: undefined` после substType) — nullable-поля моно-инстанса тоже `X*`.

**Границы (задокументированы):** примитивы/string/коллекции/tuples/алиасы в union → прежний `opt_`; `Ref/Arc/Weak`-обёртки — свои pointer-модели; явный ctor с параметром `Node | null` и `this.next = next` → E422 (обход: присваивание в теле через new/null).

Тесты: 07-classes/classes/{nullable-field-recursive [R] gcc 3/live=0, nullable-field-null-assign [F], nullable-field-mutual [F], nullable-field-string-cascade [R], err-nullable-field-assign-local [E] E422}; err-value-cycle переписан на by-value self-поле; 07:79→84, всего 2475. Спека: 07-classes-ownership.md секция E129 переписана (nullable = pointer-ребро) + «Nullable-поля пользовательских классов → X*», INDEX (18).

## §41. #360 — Array_ move semantics: let-copy/reassign/алиасы (2026-12-07)

**Рана:** `let b = a` (массив) эмитил поверхностную C-копию хендла: нет E002-пометки (чтение `a` после копии молча делило данные), нет const-чека (E003/W008), нет затирания, cleanup payload оставался у источника → назначение никогда не освобождается (утечка при heap-массиве). Reassign `b = a` — то же. Хуже: `push` на копии стек-литерала → `realloc` статического буфера + `free` в cleanup = UB.

**Механика:**
- **`tryArrayMoveDecl`** (vardecl.ts, module-scope): единая точка для Ident-init на ТРЁХ декларационных маршрутах — annotated `else`-ветка (`let b: T[] = a`), inferred-ветка (`let b = a`, до exprToC — иначе marking триггерил бы E002 на самом init, урок #359 п.2), Array_Tuple_-ветка. `Array_ref_` остаётся копией (borrow-элементы — не owner). Условие входа: `src.isArray && src.ctype === ctype && !endsWith(' *')`. Проверки: E002 (до эмита), const → strict+W008 (zeroable, массивы interior-mutable) иначе E003, isRefParam → E004. Эмит `${ctype} ${name} = ${init.name};` (goto-cleanup predecl → без объявления), `_arrayCleanupTransfer`, define, пометка `_moved`, затирание `a = (Array_T){0};` при `let` | (const && strict && zeroable) — таблица зеркалит generic-Ident-ветку структур. **C-const на назначении НЕ ставится**: interior-mutable, `const b = a; b.push(4)` легален (TS-семантика const = запрет reassign, не мутации).
- **Reassign** (assign.ts, третья ветка move-tracking рядом с opt_ref_/_isHeap): те же проверки + пометка + `_arrayCleanupTransfer` + затирание через `_pushPostStmtCleanup` (ПОСЛЕ строки `b = a;` — #359 п.2 идиома).
- **`_arrayCleanupTransfer(src, dst, elemIdent)`** (codegen.ts): ищет точную строку `tsc_array_free_${elemIdent}(&${src})` по `_blockCleanupStack` (сверху вниз) → `_loopBodyCleanups` → `_throwsOwnedVars`, удаляет (+ из set), регистрирует `&dst` через `_registerSymCleanup` (рамка объявления dst), если dst ещё не владеет. Источник без регистрации (стек-литерал) → ничего (dst на стек-буфере, free не нужен).
- **litHeapify-алиасы** (nested-fns.ts `preScanNestedFns` + program.ts top-level seed): в pre-scan строится `Map<alias, root>` из VarDecl с Ident-init (цепочки `let b = a; let c = b` → резолв до корня, guard 32); `push` на алиасе помечает КОРЕНЬ — объявление литерала heapify-ится (memcpy + cleanup), затем move переносит cleanup на алиас. Механика сходится: heapify корня → move → transfer → push на heap-хендле.

**Осознанные границы (не баги, задокументированы в спеке 08):** call-args `foo(a)` — на момент #360 пометка/E002 без zero-out: callee не освобождал параметры-массивы, единственная точка free — cleanup caller'а. **Перевёрнуто #394 Ф2:** by-value `Array_T`-параметр = owned-локаль callee — free в callee на каждом выходе + zero-out named-источника у caller'а (см. §52). Value-fn-param внутри callee: помечается, НЕ затирается (как у структур в generic-ветке). Pre-existing UB (вне скоупа): `b = a` литерала в heap-declared `b` → cleanup b фрит стек-указатель (.capacity>0); drop-on-overwrite при reassign heap→heap прежнего payload b не делается (как и для структур/opt_ref_ — отдельная тема).

Тесты: 08-collections/arrays/{move-let-copy-heap [R] gcc, move-read-after-let [E] E002, err-move-const-array [E] E003, warn-move-const-array-strict [W] W008, move-reassign-heap [R], move-literal-alias-push [R], move-annotated-typeann [R], move-const-dst-push [R]}; 08:260→268, всего 2483. Спека: 08-arrays-ownership.md (таблицы vardecl/reassign/call-args + разделы «Перенос cleanup»/«Литералы и алиасы»), INDEX (19).

## §42. #361 — Array\<@heap\>: pointer-элементы `X *`, каноническая пара имён (2026-12-07)

**Рана:** интерим-E416 `_rejectHeapClassArrayElem` (#355 п.10) запрещал `Array<@heap X>`: `resolveType(@heap X)` → `X *`, а `cTypeToIdent('X *')` → `X__` — ident-раундтрип терял указательность → `Array_X__` struct/макросы/member-access расходились. Фича: массив хранит heap-указатели, владеет элементами, каскадно деструкторит.

**Механика:**
- **Каноническая пара:** имя массива/ident элемента = голое имя класса (`Array_Node`, elemIdent=`Node`), C-тип элемента = `X *`. Две точки нормализации в types/helpers.ts: `_arrayElemIdent(ctx, et)` — C-тип → идент (`@heap` `X *` → `X`, иначе `cTypeToIdent`); `_arrIdentToCType(ctx, ident)` — идент → C-тип (`@heap` → `X *`). Раундтрип применён в 6 сайтах: resolve.ts TypeArray, new-expr.ts new Array, dispatch.ts ArrayLit, vardecl.ts аннотированная ветка, infer.ts New Array + ArrayLit.
- **Struct/макросы:** `typedef struct { Node **data; size_t length; size_t capacity; } Array_Node;`; макросы по голому имени (`tsc_array_create_Node/push_Node/free_Node`). `_ensureArrayStruct` heap-ветка (et.endsWith(' *') + classes[base]._isHeap) → `_ensureClassFree(base)` (#394 Ф3: было `_ensureHeapDestructor`) + free/push-макросы.
- **Free-каскад** (`_ensureArrayFreeMacro` heap-ветка): `for each i: if (data[i]) { X_free(data[i]); tsc_free(data[i]); }` (#394 Ф3 — было `X_destructor`) + `if (capacity > 0) free(data)` — NULL-guard на элементах защищает от double free после push-move zero-out (`n = NULL` не деструкторится повторно), capacity-guard сохраняет non-owning-семантику.
- **Push = transfer ownership** (method-dispatch.ts): Ident-источник → пометка `_moved` (E002), const → E003/W008, let → `n = NULL;` через `_pushPostStmtCleanup` (zero-value `NULL` для `X *` — `_moveZeroableC` TRUE для @heap-pointer: NULL-затирание безопасно, cleanup-guard `if (n != NULL)` прикрывает). **Прямой `push(new X(...))`:** New-аргумент эмитится ОДИН раз — elemC = argsC целиком, но ТОЛЬКО при `argsForC.length === 1 && !args[0].spread && args[0].expr.kind === 'New'` (argsToC возвращает СТРОКУ `parts.join(', ')`, НЕ массив — `argsC[0]` = первый символ '_', рана из TDD-цикла).
- **Индексация:** infer.ts Index — `Array_Node` → primMap-miss → classes[Node]._isHeap → `Node *`; Member-доступ уже роутится по `inferredType.endsWith(' *')` → `arr.data[i]->field` (dispatch.ts). Аннотированный `arr[i].field` шёл через тот же infer-путь — отдельного фикса не потребовалось.
- **Попутно (П6):** `arr.length.toString()` — `tsc_usize_to_string` не существует в runtime.h (только i32/i64/u64/f64/bool/d8–d64; нигде в корпусе не покрыто): alias-маппинг `_tsAlias` в toString-роутинге — usize/u8/u16/u32→`tsc_u64_to_string((uint64_t)(...))`, i8/i16/char→i32, f32→f64.

Тесты: 08-collections/arrays/{heap-elem-new-array, heap-elem-literal, heap-elem-annotated-empty-push, heap-elem-push-move, heap-elem-string-field [R] gcc; err-push-moved-heap-elem E002, err-push-const-heap-elem E003; warn-push-const-heap-elem-strict [W] W008 meta.json strict:safe-math}; удалён 07-classes/classes/err-array-of-heap-class (E416 больше не существует); 08:268→276, 07:84→83, всего 2490 (прогон 20). Спека: 08-arrays-ownership.md — раздел «Массивы @heap-классов (#361)». Границы: элементы только через `new` (литерал/null-слоты допускаются, NULL-слоты в free пропускаются); spread/деструктуризация @heap-массивов не реализованы (не запрашивались).

## §43. #362 — Promise-группы: деструктурирование race/any/allSettled, tuple binding Promise.all, stored promises, member-call guard (2026-12-07)

**Рана:** `const [x] = await Promise.race([...])` и аналоги — E415 «must be destructured» (не реализовано); `const vals = await Promise.all([...])` — E415 «кортежа нет»; `const p = a()` → вызов несуществующего C-символа (BAD-C) или E112; голый `a();` → implicit declaration (BAD-C); `await c.m()` → await молча исчезал, `v` undeclared (BAD-C). Все четыре зоны из ресёрча #362.

**Механика (4 шага):**
- **Шаг A — деструктурирование групп (async-stmt.ts VarDestructArr).** race/any: namedElems[0] получает тернарник `first-done ? _result : rhs` (settles с одним значением; multi-pattern → E415 «settles with a single value»). allSettled: per-item полное `_result` (Result-структа), все-done (`||` notDone), без autoprop/awaitMeta (никогда не бросает). `ctx.define` обязателен для каждого target — иначе member-доступ `r.ok` уезжает в `tsc_out_i32`. Scan-синхронизация (scan.ts VarDestructArr `groupHandled`): target-типы из items (`gai.resultCType` / per-item `sub.resultCType`) — ДО общего вывода, чтобы promoted-поля типизировались верно.
- **Шаг B — tuple binding Promise.all (п.3).** Гомогенные value-типы items → VarDecl `vals` типа `Array_T`: scan пушит backing-поле `{name: 'vals_data[N]', ctype: elemC}` (C-массив требует размер ПОСЛЕ имени — суффикс едет на name) + `ct = Array_<ident>`; stmt-эмиссия раскладывает `self->vals_data[j] = _await_j._result[.value]` + строит view `(Array_T){.data = self->vals_data, .length = N, .capacity = 0}` (non-owning, free-guard пропускает). Гетерогенные/пустые → E415 с перечислением типов. **Готч liveness:** `_scanAsyncBody`-фильтр (scan.ts) выкидывал `vals_data` — ctype ∈ safeLocal, а имени нет в `_livenessScan` (в исходнике обращений к артефактному полю не бывает; view строится в одном poll-шаге, читается после reschedule — backing обязан жить в кадре). Фикс: `/_data\[\d+\]$/.test(f.name)` в фильтре рядом с прецедентом `_forof_idx_`.
- **Шаг C — stored promises (п.2).** `ctx._deferredPromises: Map<varName, {callName, args}>` (reset на каждую async-функцию в emitAsyncFunc). scan.ts VarDecl: init = Call+Ident-callee ∈ `_asyncFuncs` → регистрация, БЕЗ поля в кадре. `await p`: `_awaitInfoOf` Ident-ветка строит AwaitInfo как у прямого вызова (args из реестра) → стандартная await-механика (ленивый старт в точке await). `_checkAwaitTarget` пропускает deferred. Группы: `_awaitItemCallNameResolved(ctx, expr)` = Call-name ?? deferred-name — 18 сайтов async-stmt/scan + `_validatePromiseGroupItems`. Guards: Ident-чтение deferred в dispatch.ts → E415 «used as a value — await it first»; голый ExprStmt async-call в control-flow.ts → E415 fire-and-forget (покрывает sync и async контексты).
- **Шаг D — member-call guard (п.1).** `_checkAwaitTarget`: Call+Member-callee, который не резолвится `_awaitInfoOf` (все std-роуты fs/sock/net/process/WebSocket возвращают info и не зацеплены) → E415 «async methods need state machines». Сама фича — issue #382.

Тесты: 10-async 151→163 (+12): promise-{race,any}/{destructure [R], err-multi-pattern [E]}, promise-allSettled/{basic — реструктуризация плоских кейсов в basic/ (walkDir не спускается в кейс-директорию), destructure [R]}, promise-all/{vardecl-tuple-binding, vardecl-tuple-throws [R], err-vardecl-hetero [E]}, promise/{await-stored [R], err-use-as-value [E], err-bare-fire-forget [E]}, promise-all/stored-items [R], async/err-await-method [E]. Всего 2502 (прогон 20, все 16 секций + book зелёные). Спека: 10-async.md (формы захвата Promise.all, примеры race/any на один элемент паттерна, раздел «Stored promises», правила await + member-call), 10-async-ownership.md (ограничения групп переписаны + пункт stored promises). Границы (часть закрыта Ф2 #398 — см. §61: повторный `await p` и stored-вне-async теперь E415): async-методы классов — #382.

## §44. #384 A2 — Clone: гейт implements/рукописный, выведенный `X_clone`, E025 (2026-12-08)

**Рана:** `structuredClone` на owned-классе/строке/массиве классов — сырая поверхностная копия (двойной release строк); `.clone()` без метода — слепой fallback `X_prop(&obj)` на несуществующий символ; `let b = x.clone()` инферился в `int32_t` (невалидный C).

**Механика:**
- **Гейт** `_classCloneable` (top-level/class.ts): `_methodNames.has('clone')` ИЛИ `implements_` ∋ Clone. Нарушение → `E025 {name} does not implement Clone` (help: implements → авто-deep-clone; рукописный clone() считается). Три входа: `.clone()` (два хука method-dispatch), `structuredClone` (conversion.ts), элементы массива (`_arrayCloneCall`).
- **Вывод** `_ensureClassClone`: `static X X_clone(const X *self)` — borrow-ABI (источник жив и владеет). Тело `X _r = *self;` + по полям: string → `tsc_string_retain(_r.f)` (retain = void → statement, НЕ выражение); класс → `_r.f = Y_clone(&self->f)` c вирусным гейтом E025 на поле-класс без Clone; nullable `X*` → malloc + clone; массив-поле → `_arrayCloneCall`; throws → retain `_base.message`; trivial (все поля примитивы) → `return *self;`; DU — per-tag ветки (bool-tag if/else vs switch `enumConstPrefix`), спящие варианты не трогаются. Циклы: `_classCloneEmitted` ставится ДО скана полей (взаимные nullable → forward-decl).
- **Конфликт имён:** рукописный `clone()` + `implements Clone` → early return в `_ensureClassClone` ДО установки флага — пользовательский метод выигрывает диспетчеризацию, `X_clone` не выводится (иначе два определения).
- **isMoveMethod** (decorators.ts ~538): исключение `m.name !== 'clone'` — clone() возвращает класс, но self заимствует: после `let b = a.clone()` источник жив. iface-класс: рукописный clone() получает `void *_self` (vtable-стиль), вызов `X_clone(&a)` валиден (X*→void*).
- **Массивы** `_arrayCloneCall` (types/helpers.ts): String/runtime-примитивы (`i32,f64,string`…) → runtime `tsc_array_slice_*` (строки retain на элемент); прочие примитивы → эмиттируемый slice-макрос; класс-элементы → гейт E025 + макрос `tsc_array_clone_<T>`; вложенные `Array_T` — рекурсивно. **GOTCHA имена макроса:** `_ca_`/`_cr_`/`_ci_` — НЕ `_a_` (runtime slice-макросы юзят `_a_`; slice-в-clone вложенность должна работать). @heap-pointer-элементы → `tsc_array_clone_X` с поэлементным `X_clone` (закрыто #387 p1 — §49; раньше E025 + help «not supported yet»).
- **Строки:** runtime.h `static inline String tsc_string_clone(String s)` = retain + возврат хэндла; размещён ПОСЛЕ обоих `#ifdef __AVR__`-бранчей (тело едино). `tsc_string_retain` = void — в expression-position нельзя.
- **Inference** (infer.ts `_inferMemberCall`, кейс ПОСЛЕ String-таблицы): `prop === 'clone'` без аргументов → тип ресивера (`String`/`'String *'` → String; `_userClass` → ctype). Массивы типизируются РАНЬШЕ в этом же методе (`filter/concat/clone → objType`) — кейс обязан стоять после, иначе перехватит массивы. Строковый clone НЕ в `_sret`-таблице и НЕ в strMethods method-dispatch (~806 unconditional): оба места перехватили бы чужие ресиверы.
- **Dispatch-хуки:** (A) value-class classSym-блок ПОСЛЕ methodInfo2 (Ident-ресиверы `a.clone()`); (B) перед `ctx._extensions` — Member-ресиверы (`this.inner.clone()`, `s.clone()`). Массив-ресиверы (`o.arrField.clone()`) до хуков — isArrayObj-свитч (inferType-based).

Тесты: 04-ownership/clone/ ×16 (13 новых): err-{structuredclone,method-clone,arr-elem-clone}-no-implements-e025 [E]; clone-{cascade,runnable [R] gcc}, method-clone-auto, field-clone-{arg,let}-e007-escape, arr-{class,string-clone [R] gcc}, manual-clone-wins, string-clone, trivial-clone. 04:151→167, всего 2539 (все 16 секций + book зелёные). Спека: 04-clone.md → **verified** (гейт, вывод X_clone, вирусность, массивы, clone как обход E007/E009; @heap/Arc-формы закрыты #387 — §49), 07-classes-ownership.md (clone в обходах E007), INDEX (строка Clone, счётчики 04=167/07=90). A1-дыры для массивов закрыты в A3 (§45): move из массива-поля `o.arrField` в let/return, `return arr2[0]: Array<Y>` — обход через `o.arrField.clone()`.

## §45. #384 A3 — E007/E009 для массив-полей и элементов-массивов (2026-12-08)

**Рана (два класса молчаливых компиляций):** (1) `return o.arr` / `let b = this.arr` / `let b = param.arr` — массив-поле уходило сырой handle-копией: владелец сохранял слот, получатель считал себя владельцем payload; (2) `return arr2[0]` / `let b = arr2[0]` (`arr2: Inner[][]`) — элемент-массив: scope-cleanup возвращающей функции освобождал backing store, на который указывал возвращённый handle. Все написания (inferred / `T[]` / `Array<T>`-TypeRef).

**Корневая причина:** Array_-интерсепторы vardecl (~1219 inferred, ~1153 TypeArray) возвращаются РАНЬШЕ поздней borrow-цепочки (Ident/Member/Index ~1836+), а сами гейты цепочки смотрят `ctx.classes.has(resolveType(...))` — **Array_-структуры регистрируются только в `_emittedArrayStructs`, НЕ в ctx.classes** → все classes.has-гейты для массив-полей всегда false. `_checkMoveOutOfOwner` тоже отваливался на `!cls?._userClass`.

**Механика:**
- `_isOwnedArrayCType(ct)` (vardecl.ts): `ct.startsWith('Array_') && !ct.endsWith(' *')` — единый предикат «owned-массив» для всех гейтов. `ref_`-элементы (`Array_ref_X`) в Index-чеках исключаются — это заимствования, копия легальна.
- `_guardArrayFieldMoveOut` / `_markArrayFieldMoved` (vardecl.ts): E003 (const; strict → W008) → E004 (Ref-параметр) → E007 (владелец без zero-out-слота: `this`, value-параметр); легальный путь — `_movedFields` + `_movedFieldLine/SourceNode` (E006 на повторное чтение) + `memset(&o.arr, 0, sizeof(Array_Inner))`. **Без `_arrayCleanupTransfer`** — heap-ность payload поля неизвестна: у получателя нет cleanup → возможна утечка, double free исключён (снято #386 — §46: инвариант heap-or-zeroed + cleanup получателя).
- Три пути vardecl: оба ранних интерсептора (guard + Index-E009 + marking) и поздняя цепочка (гейты Member-блока и marking-блока расширены `|| _isOwnedArrayCType(...)`).
- `_checkMoveOutOfOwner` (codegen.ts): Index-ветка — E009 если элемент `_userClass && _classFreeFn` ИЛИ вложенный `Array_`; Member-walk — E007 на финальном Array_-поле (Chain-обход как у классов).
- **Args остаются легальными** (§41-правило: callee не освобождает параметры-массивы, single free у владельца) — хуки диспетчера гейтятся `_userClass`-параметром и массивов просто не видят; заблокировано позитивами arg-array-field/arg-array-elem.

Тесты: +16 кейсов 04-ownership (10 [E]: field-move-{return-this,return-param,let-this,let-param}-e007, elem-move-{return,let,let-annotated,let-typeref}-e009, use-after-field-move [E006], field-move-let-const [E003]; 6 [R]: move-field-let-array (memset в expected.c), arg-array-field, arg-array-field-read-after (чтение источника после args-передачи живо — никакого E002/E006), arg-array-elem, clone/{field,elem}-array-{e007,e009}-escape). 04:167→183. Спека: 07-classes-ownership.md (таблица полей + E007-абзац + args-строка), 08-arrays-ownership.md (args-таблица + раздел Borrow-из-массива), 04-clone.md (массив-обходы), INDEX. Открыто: **#386** (закрыто — §46), #385 — self-contract move-методов.

## §46. #386 — массив-поля: free-каскад, heap-or-zeroed, присваивание `o.arr = …`, push на поле (2026-12-08)

**Рана (из §45 «Открыто»):** (1) `_ensureClassFree` не видел `Array_`-полей — `Box_free` молчал про `arr` = утечка payload; (2) стек-литералы в полях (`this.arr = [..]` → `_lit_N` без heap, capacity>0) — будущий free-каскад был бы free(stack) UB; (3) `o.arr = a` — голое присваивание без zero-out/диагностик; (4) `o.arr.push(x)` на Member-ресивере — `sym = null` → `et` дефолтный `'i32'` → невалидный C `tsc_array_push_i32(&o.arr, Inner_new(...))`; (5) `let b = o.arr` — получатель без cleanup (документированная утечка A3).

**Механика:**
- **Free-каскад** `_ensureClassFree` (top-level/class.ts): сбор owned `Array_`-полей (`_isOwnedArrayCType` на `_fieldTypeCType`), early-return-условие расширено, обычное тело — `tsc_array_free_<T>(&self->f)`, DU — per-tag ветки через `arrayByTag`. `_ensureArrayStruct` + явный `_ensureArrayFreeMacro`: для примитивов макрос lazy (не эмитится использованием) — нужен руками, иначе implicit declaration.
- **Heapify 3 сайта:** member-assign интерсептор (ниже), `classInitLiteral` field-defaults (new-expr.ts: ArrayLit-ветка перед generic exprToC, spread — legacy-путь #298 s3), `new T[n]` в поле (xmalloc + memset 0). Заодно починен `o.arr = new Inner[]`-типа эмиссия (раньше ломалась).
- **Перехватчик** `_tryArrayFieldAssign` (misc/array-field-assign.ts, hook в assign.ts ПОСЛЕ пре-чеков E011): gate `op '=' && left Member && object Ident` + owned-array field. Ветки: ArrayLit → `_lit_N` + `_d_N` xmalloc/memcpy + compound (пустой → `({0})`); New+arraySize → xmalloc+memset; Ident → E002/E003/W008/E004 + `_moved*` + `_arrayCleanupTransfer(name, dst, elemIdent, registerDst=false)` (heap-источник: handle transfer; стек-литерал: heapify-копия) + zero-out; Member → `_guardArrayFieldMoveOut` + free-old + assign + `_markArrayFieldMoved` (БЕЗ receiverCleanup — каскад владельца владеет полем); Index (`xs[0]`) → E009 (не-примитив элементы); default (clone()/вызовы) → free-old + plain. `revive()` — splice prop из `objSym._movedFields` (ре-инициализация оживляет поле). Free-old ВСЕГДА до записи (`tsc_array_free_<T>(&o.arr)` — null/zero-safe).
- **Cleanup получателя:** `_markArrayFieldMoved(..., receiverCleanupName?)` — let-путь (vardecl.ts, 2 call-site) передаёт `name` → `_registerSymCleanup(name, tsc_array_free_<T>(&name))`; field-assign путь НЕ передаёт. Иначе Assign→VarDecl-каст дал бы `free(&undefined)`.
- **Push на поле** (method-dispatch.ts): `if (!sym)` → `et` из `ctx.inferType(baseObject).slice(6)` — Member-ресивер не имеет symbol-row.
- **GOTCHA output-buffer:** self-referential fwd typedef `typedef struct Tree_i32 Tree_i32;` содержит `;` — старое правило открывало `_inTypedefBlock`, следующий top-level (`X_free`) уезжал в typedefs-секцию, которая рендерится ВЫШЕ fwdDecls (где макрос) = implicit declaration. Теперь блок открывается только строками без `}` и без `;`.

Тесты: +9 кейсов 04-ownership (3 [E]: err-field-array-{assign-elem-e009, move-assign-const-e003, move-assign-read-after-e002}; 6 [R]: field-array-{free-cascade, default-cascade, move-assign-heap-src, move-assign-stack-src, new-n, push-after-literal} — полные expected.c + expected.out). 04:183→192. Реген ожидаемых (легитимный сдвиг вывода): clone/field-array-clone-return-e007-escape, arg-array-field, arg-array-field-read-after, move-field-let-array, 03-types/generic-alias/recursive-tree, 07-classes/nullable-field-mutual. Полный регресс: все 16 секций + book зелёные (~2258). Спека: 08-arrays-ownership.md (раздел «Присваивание в массив-поле (#386)» + абзац A3 дополнен cleanup-получателя), 07-classes-ownership.md (таблица move-из-поля, E007-абзац — caveat утечки снят, _free-каскад + пример Box_free), INDEX (раздел + счётчики), оба файла → verified. Ограничение: generic-инстанциации (`Tree_i32`) не в ctx.classes — их free-макрос по generic-ветке без per-element-каскада (как и let-путь; отмечено в спеке 08).

## §47. #385 — контракт move-методов: модификатор = истина, self by value + free, receiver-marking (2026-12-08)

**Рана:** move-методы определялись эвристикой `retType === className` (decorators.ts) — метод `echo(it: Item): Item` без `move` получал `Item self` (by value), но БЕЗ callee-side free (утечка payload у caller'а, receiver затирался) и БЕЗ receiver-проверок. Настоящие `move`-методы не имели ни self-free, ни честного контракта с caller'ом.

**Контракт (зеркалит #355 для value-параметров):**
- **Маркер:** `isMoveMethod = !isStatic && name !== 'new' && modifiers.includes('move')` в MethodInfo (decorators.ts `~552`) — единственный источник истины; эвристика retType удалена. ABI-сдвиг: класс-возврат без `move` → заимствующий `const A *self` / `A *self` (const, если тело не мутирует через `self->`).
- **Callee** (func.ts): `selfIsPointer = !isCtor && !isMoveMethod`; при move + юзер-классе `_ensureClassFree(className)` → `A_free(&self)` в `_paramCleanups` → flush на провале/ранних return/goto-cleanup. `return self;`/`return this;` подавляет через `_suppressCleanupFor('self')` — в Return-ветке `_retOwnedName` нормализует `this`→`self` (matcher-строки содержат `&self)`).
- **Caller** (method-dispatch.ts): value-ветка при `isMoveMethod` — `_moveMarkOwnedArgs`, затем `_markMoveMethodReceiver`: E016 (Ref/Mut/Arc), E002 (moved), пометка `_moved*`, zero-out `a = (A){0};` в `_postStmtCleanups` для let/`_isFnParam`/const+strict(`_moveZeroableC`); const вне strict → E003 (строгий паритет с args). E002 на повторное чтение — автоматом через `_checkMoved` на Ident-эмиссии.
- **Receiver-guard** (всегда, БЕЗ исключения «тривиально копируем» — иначе blind-fallback = невалидный C): Member/Index receiver + move-метод → E007 (путь `root.p1.p2` сборкой сегментов) / E009 (тип из `inferType(.object).slice(6)`).
- **E412:** `move new`; `move` на `@heap`-классе (декларация + safety-net в heap-ветке dispatch); `return this;` из заимствующего метода при классе с `_classFreeFn` (поверхностная копия алиасит payload).
- **Statement-позиция** (control-flow.ts ExprStmt): move-вызов с owned-возвратом → `A _move_call_N = <call>; A_free(&_move_call_N);` — free-функция по ТИПУ ВОЗВРАТА (`MethodInfo.retType` — новое поле, заполняется в decorators.ts) через `_ensureClassFree(retT)`, НЕ по классу receiver. Void/no-free → plain call. Затем `_flushPostStmtCleanups` (zero-out receiver едет после).
- **`return this;` из borrow-метода** (control-flow.ts): `_thisDerefIfWhole` — ТОЛЬКО когда `this` есть всё возвращаемое значение + `thisSym.isPointer` + `_expectedType === thisSym.ctype` → `(*self)`. Гейт обязателен: широкий хук на Ident-'this' в return-контексте ломал `return this.x` → `(*self)->x` (3 реф-теста красные). E412 для owned-field классов см. выше.

**Готчи:**
- suppression-матчеры cleanup ищут подстроки вида `&self)`/`(self)`/`(self,` — `_suppressCleanupFor('this')` не матчится: нормализуй имя до `self` ДО проверок.
- `MethodInfo.retType` нужен и вне move (statement-position ветка), но обязателен для move: freeFn берётся от return-типа.
- `b = Builder_set(&b, 42)` (borrow-метод, in-place мутирующий и возвращающий `(*self)`) — безопасная C-самокопия структуры: whole-class assign-интерсептора нет, перехватчики полей не триггерятся на Ident-приёмник самоприсваивания структуры.

Тесты: +7 кейсов 07-classes/methods (move-consume, move-early-return, move-stmt-pos, move-void-consume [R gcc]; move-read-after-e002, move-field-receiver-e007, err-move-new [E]); err-move-on-const переписан под контракт; 2 golden отмигрированы (move-method — `Builder_set(Builder *self)` + `return (*self)`; classes/method-param-forward — `Item_echo(const Item *self, Item it)` receiver жив). 07:90→97; полный корпус 16 секций + book = 2571 ✓. Спека: 07-classes-ownership.md (таблица передачи + раздел «Контракт move-методов (#385)»), 07-this.md (codegen-контракт + `return this` из borrow), INDEX (07 + итог 2571 + прогон 23).

**Follow-up (прогон 24, хвост найден сверкой при закрытии):** move-метод под интерфейсом — `class Impl implements Eater { move consume() }` (в теле interface `move` не парсится, но структурная типизация пропускала реализацию): `emitVtableConstant` клала by-value `Impl_consume(Impl self)` в слот `void (*)(void *self)` — несовместимый fn-pointer + вызов реинтерпретирует `e.self`-указатель как структуру. Фикс: в цикле проверки реализации (class.ts:521) matched-метод с `modifiers.includes('move')` → E412 (`"...is \"move\" and cannot implement interface method...: interface dispatch passes self by reference"`). +1 кейс err-move-iface-impl [E]; 07:97→98 (итог 2572); спека 07-classes-ownership (E412-список) + 07-interfaces (примечание). Готч: проверка по AST-модификатору matched-метода, не по `_methodNames` — vtable-константы эмитятся до/независимо от регистрации методов в метаданных.

## §48. #388 — self-referential / generic массив-поля: fwd-typedef, каскадный free-макрос, параметр-массив в поле (2026-12-08)

**Рана (4 бага):** (1) `class Node { kids: Node[]; }` — typedef `Array_Node` ссылался на `Node` и уходил в typedefs-синк РАНЬШЕ определения `Node` = invalid C; варианты: прямой self-ref, вложенный `Node[][]`, ссылка на класс ниже по файлу (`Box{kids: Node[]}` до `Node`), generic-моно (`Tree<T>{kids: Tree<T>[]}`); (2) free-каскад self-ref поля не собирался: `_ensureArrayFreeMacro` class-ветка требовала `_classFreeFn`, но класс был посреди эмиссии своего `_free` (`_classFreeEmitted` уже стоит, `_classFreeFn` ещё нет) → макрос без каскада = утечка kids; (3) `this.arr = a` (параметр-массив в owned-поле) — generic fallthrough интерсептора: у param-символа нет isArray-флага, Ident move-ветка не матчилась → сырая handle-копия: free-каскад владельца освобождал память caller'а (stack-литерал-аргумент → free(stack)-крэш, heap-аргумент → double free); (4) `new Foo<i32>()` на ctor-less шаблоне эмитил вызов никогда не определённого `X_new()`.

**Механика:**
- **Bug 1** `_ensureForwardDeclForArrayElem`: эмитит `typedef struct X X;` перед строкой, уходящей в typedefs-синк (для ещё не эмитированных — на текущей позиции; решает структурный peek `_arrayElemRefersTo`). Определение класса переключается на named-struct-форму (`typedef struct X {...} X;` — тег обязателен, иначе fwd конфликтует с анонимным определением), в visitClass И emitMonoClass.
- **Bug 2** `_classFreeStack: string[]` (codegen.ts): `_ensureClassFree` пушит className на время эмиссии (pop на всех выходах — trivial-return, DU-return, обычный). `_ensureArrayFreeMacro` class-ветка расширена `(_classFreeFn || _classFreeStack.includes(et))`, имя `_classFreeFn ?? \`${et}_free\`` — детерминировано и безопасно: макрос раскрывается на use-site ниже обоих определений, а поле-массив — само ресурс, значит `_free` класса точно будет эмитирован.
- **Bug 3** (array-field-assign.ts, ветка до Ident-move): параметр-массив в owned-поле → единственный легальный вариант — копия (правило «массив-параметр не принадлежит функции»: забирать нельзя, запрет ломал бы `new Box(a)`): xmalloc + memcpy + per-element retain по push-контракту (String-элементы, String-слоты класс-элементов); без move-маркинга и zero-out — параметр жив после присваивания.
- **Bug 4**: generic-моно зеркалит не-generic семантику new: ctor-less + args → E415; ctor-less + 0 args → zero/field-default литерал, НЕ вызов.
- **Push-site**: пуши в класс-элементные поля теперь ensure'ят free/push-макросы на месте (раньше только `_pushDecBase` для числовых элементов) — иначе вызов при неотработавшей `_ensureArrayStruct` class-ветке ссылался на неопределённый макрос.

Тесты: 04-ownership 192→202 (+10): bug 3 — ctor-array-param-field{,-str}, fn-array-field-param-copy [R gcc]; bugs 1+4 — selfref-array-{order,nested}, fwd-array-elem-order, generic-selfref-array, generic-no-ctor-{new,args}; bug 2 — selfref-array-cascade-free [R]; 3 expected.c регенерированы (03-types/generic-alias/recursive-tree, generic-selfref-array, selfref-array-order — named-struct форма). Попутно открыт #389 (array literal в call-позиции игнорирует тип параметра). Спека: 07-classes-ownership (раздел forward-typedef), 07-generics (моно-инстанциация), 08-arrays-ownership (строка параметра + ctor-абзац; снят устаревший Tree_i32-клейм), INDEX.

## §49. #387 — @heap и Arc deep clone: указательная форма `X_clone` + роутинг (2026-12-08)

**Рана:** (p1) `.clone()`/`structuredClone` на @heap-классе — невалидный C/поверхностная копия хэндла; массивы @heap-указателей (`X[]` с элементами `X *`, #361) — E025 «not supported yet»; (p2) `structuredClone(arc)` → `(Node *)(a)` — тихий алиасинг хэндла (мутация «клона» меняла источник), `.clone()` на Arc → `int32_t b = a.clone()` invalid C.

**Механика:**
- **@heap-форма** (p1, class.ts): `static X *X_clone(const X *self)` — `tsc_malloc` свежего блока, `*_r = *self`, затем категории полей: string → `tsc_string_retain`; вложенный value-класс → `Y_clone(&self->f)`; nullable → malloc + клон pointee; @heap-поле → `Y_clone(self->f)` (указательная форма каскадит по цепочке без `&`); массив-поле → `_arrayCloneCall`. Helper `_isHeapPtrType` (types/helpers.ts).
- **Arc-форма** (p2, class.ts): та же структура, но блок — `tsc_arc_alloc`, и после `*_r = *self` ЯВНЫЙ сброс заголовка `_r->_refcount = 1; _r->_weakcount = 0;` (copy затягивает refcount источника). Детекция Arc-класса — только pre-scan `_arcClasses` (`new Arc<T>`, TypeAnn Arc/Weak, TypeRef Weak в program.ts); структурного флага в cls нет.
- **Поля `Arc<Y>`/`Weak<Y>` поверхностны** (заранее документированное правило): шареный указатель = корректный клон, новых категорий не заводилось; weak-ссылки клона продолжают указывать на ИСХОДНЫЕ блоки.
- **Приоритет форм** в `_ensureClassClone`: рукописный `clone()` (early return) → @heap (`cls._isHeap`) → Arc (`_arcClasses`) → trivial → value → DU. @heap/Arc DU-классы → E025 + help «derived clone for discriminated-union ... not supported yet».
- **Роутинг** (обе фазы × 3 точки): method-dispatch `.clone()` и conversion.ts `structuredClone` — ветки «тип.endsWith(' *')» + `_isHeap`/`_arcClasses`, вызов `X_clone(objC)` по указателю БЕЗ `&`, гейт `_classCloneable` → E025 до эмиссии; infer.ts `prop === 'clone'` → возвращает `X *`.
- **X\*-элементные массивы** (p1, `_arrayCloneCall`): макрос `tsc_array_clone_X` с поэлементным `X_clone` — свежая аллокация на элемент, клон-массив владеет своими pointee. **GOTCHA имя:** канонический идентификатор элемента даёт `_arrayElemIdent('X *')`; `cTypeToIdent('X *')` минтит битый `X__`.

**Готчи:**
- `tsc_arc_alloc` = calloc (нулевые поля) — `*_r = *self` пишется ПОСЛЕ и перетирает ARC-заголовок значениями источника; сброс refcount/weakcount обязателен и стоит сразу после copy.
- Runner-фильтр — ОДИН субстринг-аргумент: `runner.ts "clone/arc" --no-gcc`; `-t` НЕ флаг раннера (не-`--`-аргументы склеиваются в фильтр и матчат всю фазу → таймаут).
- Прямой `gcc` из Git Bash падает молча (MSYS2 cc1 хочет login-bash env) — компилируемые проверки только через runner или `/c/msys64/usr/bin/bash -lc "gcc ..."`.

Тесты: 04-ownership 202→212 (+10): p1 — clone/heap-{method-clone,structured-clone,clone-next,array-clone} [R gcc], err-heap-clone-no-implements-e025 [E]; p2 — clone/arc-{method-clone,structured-clone,clone-fields,clone-array-field} [R gcc], err-arc-clone-no-implements-e025 [E]. Смежные фазы зелёные (03:601, 07:98, 08:276, 09:156). Спека: 04-clone.md (разделы @heap + Arc, NOT YET убран, verified @ 2026-12-08), 04-arc-weak.md (строка таблицы `a.clone()` = deep copy), INDEX. Tech-debt по П6: #391 и #392 закрыты 2026-12-08 (86301413, 2a214438) — механика в §50.

## §50. #389/#391/#392 — контекстная типизация method-args, владение inferred Arc, каскад @heap-деструктора (2026-12-08)

**Раны:** (#389) массив/числовые литералы в аргументах method-call игнорировали тип параметра — `o.fill([1,2,3])` при `fill(a: i32[])` эмитил `double[]`/`Array_f64` в `Array_i32`-параметр = invalid C; (#391) inferred-биндинги `X *` (X ∈ Arc-классы, без typeAnn) не владели ссылкой — retain на let-копии не эмитился, release-cleanup результатов fn/клонов отсутствовал (тихие утечки); (#392) @heap `X_destructor` фрил только string-поля — nullable-поля (`next: Node | null`) не каскадили, клон-цепочки из `X_clone` (#387) утекали.

**Механика:**
- **#389** (37187fa9): `argsToC` (method-dispatch.ts) получил 4-й параметр `paramTypes`, per-arg `_expectedType` (зеркало call-dispatch.ts); helper `_methodParamTypes(ctx, baseObject, sym, prop)` — static/pool классы через `_methodNames`, интерфейсы через MethodSig, instance через `sym._isHeap`/`opt_ref_`/`ctype`; обёртка в codegen.ts пропускает paramTypes.
- **#391** (86301413): vardecl.ts — флаг `_isInferredArc` вычисляется ДО suppressConst (~строка 1058; const надо подавить), условие: `!typeAnn && ctype.endsWith(' *') && init is Call` + fresh-owned источник — fn returnType `Arc<T>` (retain'ит для caller), `structuredClone`, `.clone()` (свежий tsc_arc_alloc). Заёмы НЕ релизят: Member/Index читают хендл владельца, `Weak<T>`-return не владеющий (аннотированный Weak тоже без cleanup). Копия `let b = a` — общий define ставит источнику isArc → isArc-ветка retain срабатывает. Cleanup: `X_free(b); tsc_arc_release(b)` (X_free только при string-полях).
- **#392** (2a214438): class.ts `_ensureHeapDestructor` — СВОЯ проверка union-формы (`X | null`: единственный non-null leaf — TypeRef без typeArgs на @heap-класс); каскад `if (p->f != NULL) { X_destructor(p->f); tsc_free(p->f); }`; взаимные циклы — forward-прототип через детект in-progress (`_heapDestructorEmitted && !_heapDestructorDone`; новый флаг `_heapDestructorDone` в ClassMeta). СТРОГО СОПРЯЖЁНО: stmt.ts visitBlock — field-entries @heap-владельцев больше НЕ эмитят отдельные field-free (двойной free с каскадом деструктора); регистрация field-entry жива для drop-on-overwrite/эскейпов. Field-entries существуют только для @heap-цепочек (_heapMemberPath) — пер-хоп гарды (`a->next != NULL && a->next->next != NULL`) заменены рекурсией деструктора любой глубины. **#394 Ф3 (92ab8c94):** `_ensureHeapDestructor`/`X_destructor` упразднены — каскад живёт в `X_free` (union-shape механика перенесена), forward-прототипы для взаимных циклов через `_classFreeStack` (#388).

**Готчи:**
- `_nullableUserClassFieldPtr` (codegen.ts) НЕ годится для поиска nullable-полей в деструкторе — он исключает @heap-inner (p2 alias model, #359); в #392 инлайнится собственная инвертированная проверка.
- `const s = share(x)` (inferred Arc) обязан эмититься без C-`const`: `tsc_arc_release` декрементит `_refcount` pointee → gcc «decrement of read-only member». Семантический const проверяется в TSClang.
- `ctype` в vardecl.ts стабилен после строки ~1028 — `_isInferredArc` считается от него до suppressConst и до define; старое место вычисления (~2204) слишком поздно для const.
- Move-источник в тестах объявлять `let`: `const b = new Node(5); a.next = b` — compile error.
- Побочно закрыты утечки conditional-assign (`if (c) a.next = new X()`) — деструктор владельца каскадит независимо от регистрации field-entry.

Тесты: 04-ownership 212→215 (#391 — arc/inferred-{copy,clone}-cleanup [R gcc] с `tsc_debug_live_arcs()` after=0; #392 — clone/heap-destructor-cascade [R gcc] с `tsc_debug_live_heap()` before=0/after=0), 08-collections 276→277 (#389 — arrays/method-arg-param-type). Фазы зелёные: 04:215, 07:98, 08:277, 10:163, 14:342. 6 expected.c обновлены под #391 (кодифицированные утечки: shared-retained-on-return, arc-clone-*, arc-method-clone, arc-structured-clone, shared-return-no-borrow), 8 — под #392 (07-classes heap-field-* ×7 + 14-stdlib desktop-heap-recursive: каскад в деструкторе, отдельные field-free убраны). Спека: 04-arc-weak.md (инферред-таблица + const-подавление), 07-classes-ownership.md (C-вывод, #359 п.2 переписан, E129-абзац), INDEX. Известные лакуны (вне скоупа): массив-поля Arc-объектов не каскадят поэлементный free через `tsc_array_free_*`; вторая лакун закрыта #394 Ф3 — пустое тело → нет функции и нет вызова.

## §51. #396 — over-retain свежего RHS в string field/array assign + реификация смешанного тернарника (2026-12-08)

### Раны
String-присваивание в слоты-владельцы (поле Member, элемент массива Index, локаль reassign) безусловно делало `tsc_string_retain(_tsc_tmp)`. Для заёмного RHS (Ident/Member/Index) retain обязателен — два владельца держат по своей ссылке. Для свежего RHS (конкатенация, результат вызова: refcount=1, temp уже единственный владелец) retain давал rc 1→2, а единственный release при drop оставлял rc=1 навсегда → утекала каждая heap-строка, записанная в поле/элемент через concat/вызов.

### Механика
- Общий классификатор `_rhsIsBorrow(ctx, node)` (codegen/misc/arrays.ts): Ident/Member/Index = заём; Ternary рекурсивно по веткам («хотя бы одна заёмная → весь тернарник заём»); остальное (литерал, concat, call) = свежий rvalue. Делегат `ctx._rhsIsBorrow` (codegen.ts ~2472).
- Retain условен на 5 сайтах: assign.ts — локаль-String (~407), String Member/Index (~418), Class Member (~444), Class Index (~697); call-dispatch.ts ~121 (super(msg) Error-базы) — старые ad-hoc предикаты заменены общим.
- Смешанный тернарник в String-слот (`s = c ? "a"+x : s2`): интерцептор в assign.ts ПОСЛЕ вычисления `l`, ДО генерации `r` (иначе ветки сгенерировались бы дважды — двойные side effects). Реификация: `{ String _tsc_tmp; if (c) { _tsc_tmp = <fresh>; } else { _tsc_tmp = <borrow>; tsc_string_retain(_tsc_tmp); } tsc_string_release(slot); slot = _tsc_tmp; }`. Index-слот через `String *_tsc_ptr_N = &(slot)`.
- Литералы (rodata, `_refcount=NULL`) retain ничего не делал — 21 expected.c регенерирован механически (единственный дифф: пропал no-op retain на STR_LIT; каждый дифф просмотрен глазами).

### Готчи
- Классифицировать смешанный тернарник как fresh — unsound (заёмная ветка делила бы чужую ссылку → use-after-free); как borrow — течёт (fresh-ветка rc 1→2). Реификация — единственный звукый вариант. Для payload-retain слотов классов смешанный тернарник пока консервативно заём (зафиксировано в спеке).
- Лакуна #394 «`arr[0]=v` не растит length → free-цикл не освобождает элемент» закрыта #404 (§69): индексная запись идёт через `tsc_array_set_checked_<T>`, capacity-ctor массивы можно строить и через индексное присваивание (fill-forward растит length). Литерал `let arr = ["x"]` без scope-exit cleanup — остаточная лакуна.

### Тесты
04-ownership 215→223 (+8: strings/field-assign-fresh-rhs [R], strings/array-elem-assign-fresh-rhs [R], strings/ternary-mixed-fresh-arm-local [R], strings/ternary-mixed-fresh-arm-field [R], strings/ternary-all-fresh [R], strings/field-assign-borrow-retain [R lock], strings/field-assign-self [R lock], arc/field-assign-fresh-rhs [R] — зонды `tsc_debug_live_strings()` after=0). Фазы зелёные: 04:223, 08:277, 07:98, 03 (class-field 6 + DU 13), 14:342, 09:156, 06:140. Спека: 03-types/03-strings-ownership.md (классификация RHS #396 + раздел «Тернарник в RHS»). Corpus 2596→2604.

## §52. #394 — universal drop: единая X_free + universal array ownership (2026-12-09)

### Раны
- **Две drop-функции на класс**: `X_destructor` (@heap-механика, union-shape-скан #392) и `X_free` (classFields-скан) расходились; @heap-класс без owned-полей эмитил пустой деструктор + вызовы (безвредный мусор).
- **Стек-литералы ломали инвариант «capacity > 0 ⇒ heap data»**: массив-литерал в owning-слоте эмитился `static`/стек с capacity=0 — первый `push` делал realloc статического хранилища = UB; async-контексты алиасили один статический литерал между состояниями/итерациями.
- **By-value `Array_T`-параметр без ownership**: callee не освобождал (утечка) при независимом использовании; `foo(o.arr)` / `foo(arr2[0])` молча копировали owned payload → double free после #386/#388-каскадов.
- **Результат вызова с Array_T-типом без cleanup**: `let a = makeArr()` утекал.

### Механика — Ф1: universal literal heapification (5a0c4713, 48da2e91)
- Owning-литералы (массивы, `Array.of`, `Object.keys`, выражения-литералы) — heap-стейджинг `_lit_N` → `_tsc_arr_data_alloc` + memcpy; capacity > 0 всегда. capacity=0 остаётся только у non-owning range-views (`a.slice()`, заёмные `ref_`/`Tuple_*_ref_*`).
- Owning-slot retains: слоты-владельцы retain-ят заёмной RHS, литеральные — нет (STR_LIT immortals: `.capacity=0, ._refcount=NULL` → release-guard no-op; free Array_string со STR_LIT-элементами безопасен).
- Top-level split-init для глобальных owning-инициализаторов (расширение #365-гейта).
- Arc<T>-field mechanics + primary-slot death convention: владелец умирает первым, `tsc_arc_release` в X_free.

### Механика — Ф2: universal array ownership (59570e1e)
- **By-value `Array_T`-параметр = owned-локаль callee** (зеркало #355 value-class): `tsc_array_free_T(&arr)` на каждом выходе, `return a;` подавляет (`_suppressCleanupFor`), caller затирает named-источник post-stmt (E002 после). Литерал/rvalue-аргумент = heap-temp, callee освобождает. `foo(o.arr)` → E007, `foo(arr2[0])` → E009, const → E003; escape — `.slice()`/`.clone()`.
- **Call-result death sites**: `_callReturnsOwnedArray` (vardecl.ts) — структурная проверка «Call с inferred by-value Array_T-типом» даёт destination-слоту cleanup; заёмные view исключены. Global/program-lifetime caveat: глобальный реципиент — `.slice()` или Ref.
- **Async-литералы**: statement-free top-level helper `static inline Array_T _arrlit_N(void)` — heap-store внутри, вызов в любом async-контексте (`_selfE` discards pre-lines) даёт свежий heap-массив; переживает remount poll-функции.

### Механика — Ф3: X_destructor ликвидирован (92ab8c94)
- `X_destructor`/`_ensureHeapDestructor`/`_heapDestructorEmitted`/`_heapDestructorDone` удалены. Единственная drop-функция — `X_free` (lazy, `_ensureClassFree`): NULL-guard + string-releases + nullable-@heap-каскад + Array_-поле-каскад; forward-прототипы для взаимных циклов через `_classFreeStack` (#388-контракт mid-emission).
- Точки смерти зовут `_heapDeathDrop(ctx, className, ptrExpr)` → `X_free(p); tsc_free(p)` или голый `tsc_free(p)`, если у класса нет `_classFreeFn`.
- Правило «пустое тело → нет функции и нет вызова»: empty-skip в `_ensureClassFree` (нет owned-полей → `X_free` не эмитится, вызовы деградируют до `tsc_free`). #395 закрыт как растворённый.
- Вывод байт-в-байт идентичен до Ф3 (X_destructor не имел живых вызывов в корпусе) — верифицировано полным прогоном 2621/0.

### Готчи
- `let a = [1,2,3]` в цикле — НОВЫЙ heap-массив на каждой итерации (было: алиасинг одного статического). Семантика TS-корректна; на embedded следить за размером/фрагментацией.
- Тесты с зондами `tsc_debug_live_*` для массивов из литералов: after=0 требует честного free-пути (параметр/cleanup/scope-exit) — «литерал живёт вечно» больше не работает.
- `new Array<T>(cap)` + прямой `arr[0]=v` не растит length — free-цикл по length не увидит элемент (лакуна из §51, вне скоупа).
- MapEntry — store-only free: map владеет ключами, копирование без retain.
- C-const подавление обязательно для owned-инферред-слотов (см. §50 готчу про `tsc_arc_release` на read-only member).

### Тесты
04-ownership 223→233 (+10 — literal heapification, owning-slot retains, Arc-field mechanics), 08-collections 277→283 (+6: err-call-arg-field-array-e007, err-method-arg-const-array-e003, param-owned-push-named, param-owned-readonly-named, param-return-move, expr-lit-arg-push), 10-async 163→164 (+expr-lit-arg-push). Три старых [run]-теста (arg-array-elem/field/read-after) переведены в [E] по П6. Полный прогон (25) 2026-12-09: 2621/0, все 16 секций + book. Спека: 08-arrays-ownership.md (разделы «Литералы — всегда heap», «Передача в функцию», «Результат вызова» — переписаны), 07-classes-ownership.md (X_free C-вывод из реального компилятора, E007/E009-строки, #359 п.2), 10-async-ownership.md (`_arrlit_N`-раздел), INDEX.

## §53. #390 — каскадный free-макрос при ПОЗЖЕ объявленном классе-элементе (2026-12-09)

### Рана
`class Box { kids: Item[]; tag: string; }` при `class Item { name: string; }` НИЖЕ `Box` — `tsc_array_free_Item` запекался raw (только `_tsc_arr_data_free`), без `Item_free`-каскада → строки элементов утекали. Порядок объявления менял форму макроса: тот же код с `Item` выше `Box` давал каскад. Resourceless-элемент (без owned-полей) остаётся raw корректно — регрессия `fwd-array-elem-order` зелёная.

### Диагноз (premise issue устарел после #394)
Гипотеза issue «класс-элемент ещё не зарегистрирован в `ctx.classes` при запекании макроса» неверна: к этому моменту он УЖЕ зарегистрирован (pre-scan Phase A.0 регистрирует все классы до эмиссии). Реальная дыра: `_classFreeFn` вычисляется ЛЕНИВО в `_ensureClassFree`, а array-field ветка `_ensureClassFree` (class.ts, ветка массив-полей) зовёт `_ensureArrayFreeMacro` НАПРЯМУЮ — минуя ensure-first гейты, которые есть у `_ensureArrayStruct` (helpers.ts) и classFields-ветки. Макрос — первый, кто спрашивает: `_classFreeFn` ещё null → raw-форма.

### Механика (types/helpers.ts, единая точка входа)
- **Ensure-first на входе `_ensureArrayFreeMacro`**: элемент — класс, не на `_classFreeStack` и `_classFreeEmitted` false → `ctx._ensureClassFree(elem)` ДО выбора формы макроса. Одна точка покрывает ВСЕ call-сайты (push-макросы, vardecl, closures, async) — fix в call-сайтах разросся бы и разошёлся бы с гейтами.
- **`_fwdDeclFreeIfPending(ctx, cls, efree)`**: элемент-класс in-flight (на `_classFreeStack` ниже текущей эмиссии, но не верхний) → `static void X_free(X *);` в top-sink выше первой использующей функции. Взаимные циклы `A { bs: B[] }` + `B { as: A[] }`: `B_free` раскрывает макрос A и зовёт `A_free` до её определения. Ключ `fwdfree_<fn>` в `_emittedHelpers` (namespaced — прецедент array-of-arrays ветки). Вызывается из value-class cascade-ветки и @heap pointer-ветки.
- **Self-recursion** (элемент = текущий эмитируемый класс, верх `_classFreeStack`) — прототип НЕ нужен: имя детерминировано, макрос раскрывается ниже определения (#388-контракт).

### Готчи
- `_emittedHelpers` кэширует макрос НАВСЕГДА — ensure-first обязан стоять до первого запекания, иначе raw-форма фиксируется навсегда. Вот почему фикс на входе функции, а не в call-сайтах.
- Инфраструктура («регистрирован» ≠ «обеспечен») — ленивость `_classFreeFn` это отдельный слой от регистрации класса; любой новый прямой вызов `_ensureArrayFreeMacro` обязан помнить про ensure-first (теперь бесплатно — он внутри).
- **#397 (pre-existing, отдельный issue)**: @heap-класс-элемент, объявленный ПОЗЖЕ массива → `Array_X` typedef value-form `X *data` вместо канонической `X **data` (#361-пара) → invalid C на `->`-чтении/push-касте. Верифицирован `git stash`-сборкой ДО фикса #390 — не регрессия. Красный тест-кейс НЕ закоммичен (П6: issue + error-test вместо тихого бага — тест появится с фиксом #397).

### Тесты
04-ownership 233→235: `later-elem-class-array-cascade` [R] gcc (issue-репро, каскад + Item_free над Box_free), `mutual-array-cycle-cascade` [R] gcc (A↔B, forward-прототип). Полный прогон (26) 2026-12-09: 2623/0, churn ноль. Спека: 08-arrays-ownership.md (контракты порядка: позже объявленный элемент → каскад; взаимные циклы → прототип; самоссылка → без прототипа), INDEX (таблица догнана с фактом раннера: 04:215→235, 08:277→283, 10:163→164, Всего 2623).

## §54. Дизайн: allocator attribution — @alloc(strategy), эпик #399 (2026-12-10; стадии 0–2 реализованы, арены — stage 3)

Полный дизайн-док сессии: `packages/spec/design/allocator-attribution.md` — там ВСЁ: отвергнутые
альтернативы (per-site боксинг, флип heap-дефолта, import-site декоратор, dispose/free/clear,
пропагация вложенных аллокаций, скоуп-привязанные арены), реестр нейминговых решений,
семантики heap|pool|arena, drop/reset, этапы 0–4, открытые вопросы. При работе над #399 читать
док, не восстанавливать по этому параграфу. Арены — ТОЛЬКО ручной reset (решение сессии,
YAGNI): аффилиации «объект ↔ арена» в ownership-чекере не существует, вложенные аллокации
всегда идут по своей стратегии.

Суть в пять строк: расцепить представление+владение (единое `X*` для всего семейства, `opt_ref_X`
умирает — пререквизит-этап 1) и источник байтов (`@alloc(strategy: "heap"|"pool"|"arena", size?, name?)`);
сахара `@heap`/`@pool(N)`/`@arena(name)` без breaking; правило «деструктор — всегда, память — по
стратегии (арена: только reset)»; `drop(obj)` — языковая builtin (Rust-семантика потребления),
`arena.reset()` — stdlib-метод (bumpalo/Zig). Нейминговый принцип: владение — у Rust,
аллокаторные — у bumpalo/Zig, чужая семантика не заимствуется (dispose отвергнут).

Попутно найдено спек-противоречие (этап 0 эпика): `@packed`+`@align` — 15-decorators.md:684
называет комбинируемыми, reference (№3/№4) — несовместимыми.

## §55. #397 — pointer-форма `Array_X` при ПОЗЖЕ объявленном @heap-классе-элементе (2026-12-15)

### Рана
`class Box { kids: Item[]; tag: string; }` выше `@heap class Item` — Phase A резолвит поле `kids`
до регистрации Item (`ctx.classes.set` только внутри visitClassDecl), TypeRef-ветка resolve.ts
отдавала value-форму `Item` → `_ensureArrayStruct('Array_Item', 'Item')` пёк `Item *data`, а все
use-сайты #361 предполагают pointer-пару: касты `(Item **)` в push-макросе, чтения `data[i]->f`
→ invalid C. Порядок объявления менял форму тайпдефа.

### Механика
- Новый экспорт `_isHeapClassName(ctx, name)` (types/helpers.ts): запись реестра `ctx.classes`
  авторитетна, иначе fallback на препроход `_userClassPre` (#359 — key = source name | cname,
  `{cname, isHeap}` для всех top-level не-generic классов до Phase A). Идиома — как у
  `_nullableUserClassFieldPtr` (codegen.ts): `entry?._isHeap ?? pre?.isHeap`.
- 4 точки подключения: `_arrIdentToCType` (ident→C-тип: макросы push/free на use-сайтах),
  `_arrayElemIdent` (C-тип→ident: голое `Array_Item` без pointer-манглинга `Item__`),
  resolve.ts TypeRef-ветка (класс не зарегистрирован и pre говорит heap → `${_pre.cname} *` —
  единственная точка, где тайпдеф безвозвратно запекается), infer.ts Array_T-элемент
  (индексация `arr[i]->f` в ранних методах).
- СОЗНАТЕЛЬНО не тронуты heap-чеки эмиссии макросов (`_ensureArrayStruct`/`_ensureArrayFreeMacro`):
  их ветки зовут `_ensureClassFree`/`_classFreeFn`, которых для незарегистрированного класса нет
  (efree = null → raw `tsc_free` без каскада элементов). Макросы ленивые — к use-сайту элемент
  уже зарегистрирован (#390 ensure-first); тайпдеф — единственный запекаемый вперёд артефакт.

### Готчи
- `_userClassPre` не содержит generic-классы (mono-инстансы регистрируются на use-сайтах Phase B)
  — для них fallback молчит, как и раньше.
- Раннер корпуса поднимает `packages/cli/dist/index.js` — после правок src обязателен
  `pnpm build`, иначе тест гоняется против стейла (красный тест «не чинится» фиксом).

### Тесты
04-ownership 235→236: `later-elem-heap-class-array` [R] gcc (issue-репро: push + чтение + free).
Полный корпус 2624 (прогон (27)).

---

## §56. #399 stage 0 — E412 `@pool`+`@struct` + синхронизация спеки декораторов (2026-12-15)

**Рана (двойная):** (1) 15-decorators.md принцип 4 самопротиворечил — приводил `@packed @align(N) class` как пример «комбинируются», тогда как собственная скобка того же предложения, reference №3/№4 и 07-packed-align.md (E412) объявляют пару взаимоисключающей; (2) implementation-дыра — проверка `@pool`+`@struct` отсутствовала (reference №8 «Несовместимо с @heap, @struct» обещал её): пара молча компилировалась, ставя ОБА флага (`_isPool` → `opt_ref_T` + `_isInline` → value-семантика) и эмитя simultaneously typedef-структуру и пул-хранилище.

**Фикс:** class.ts — третий парный гейт рядом с heap+pool / heap+struct: `poolDec && inlineDec` → E412 «@pool and @struct are mutually exclusive; use one allocation strategy». Спека: 15-decorators.md принцип 4 переписан (валидный пример `@struct @packed class`, полный список 4 пар E412: packed+align, heap+pool, heap+struct, pool+struct); 15-decorators-reference.md №6 `@struct` — добавлено «Несовместимо с `@heap`, `@pool`» (симметрия с №7/№8).

**Тесты:** +4: 14-stdlib/pool/err-pool-and-struct [E] E412 (красный→зелёный), 07-classes/classes/{err-heap-and-pool, err-heap-and-struct} [E] E412 (coverage ранее непокрытых пар), 13-build/alignment/struct-packed [F] (позитив-комбинация из спеки). 07:98→100, 13:209→210, 14:342→343; Всего 2628 (частичный контроль 07/13/14; прочие — прогон (27)). Эпик #399 продолжается — stage 1 (unification opt_ref_X→X*) не начат.

---

## §57. #399 stage 1 — pool-ссылки `X *` вместо `opt_ref_X`: единая pointer-идиома с @heap (2026-12-15)

**Цель:** representation-only унификация — пул-ссылка голый `X *` (NULL-or-owns), механически зеркалит @heap. Подход зафиксирован в #399 (comment 7743102613): representation умирает, find()/findLast()/iter/Map.get семантика `opt_ref_` ЖИВЁТ (граница stage 1).

**Эмиссия:** `X_alloc(void)` возвращает `X *` (слот или NULL); `X_drop(X *self)` — слот-индекс указательной арифметикой `self - _x_pool`, сброс бита `_x_pool_mask`; new → `X *_pool_N = X_alloc(); if (_pool_N == NULL) {…}`; member `->` через ту же ветку, что @heap (`_heapBaseName`); move = ptr copy + `a = NULL`; `== null` — generic pointer path (перехват в operators.ts удалён). pool-vs-heap различаются реестром `_isPool`, НЕ префиксом ctype — все consumer-сайты проверяют `sym.ctype.endsWith(' *')` + `classes.get(...)?._isPool`. Методы уже принимали `P *self` — emitMethod не тронут, умер только call-site unwrap `.value` (method-dispatch).

**ГОТЧА №1 — Arc shape-collision:** `_arcValueSlotInner` (types/helpers.ts) детектил Arc value-слоты по ФОРМЕ `/^(\w+) \*$/` — pool-указатели теперь совпали и catch-блоки эмили `tsc_arc_release(p)` на BSS-слоте без `_refcount` (gcc: «'Particle' has no member named '_refcount'»). Фикс: `_isPool`-классы исключены — BSS-слот не Arc value-slot, cleanup принадлежит pool-drop. Правило на будущее: ЛЮБОЙ новый producer `X *` обязан проверяться против Arc-детектора.

**ГОТЧА №2 — TS null-narrowing:** `const ct = sym?.ctype` с последующим `sym.ctype…` теряет narrowing → TS18047; в условиях вида `sym?.ctype?.endsWith(' *') && this.classes.get(sym.ctype.slice(0,-2))?._isPool` держать inline-доступ, не промежуточную переменную.

**Опознавательные признаки пула в кодегене:** `endsWith(' *')` + `_isPool` (было: `opt_ref_` префикс). `_stackSizeOf` НЕ тронут — его `endsWith(' *')`-ветка покрывает пул, opt_ref_-ветка осталась для find-семьи. `_poolOptType` → `_poolPtrType` в ClassMeta.

**Отложено (stage 2, задокументировано) — ЗАКРЫТО stage 2 (§58):** обе дыры устранены: pool `new P()` zero-arg ctor теперь вызывается всегда + fresh-slot гарантия; pool `X_drop` выполняет деструктор класса ДО высвобождения слота.

**Спека:** 07-classes-ownership.md — C-вывод @pool по реальной эмиссии (заодно убран spec-drift `Gem_pool_alloc`/`Gem_pool_free`/`_Gem_pool_used` — никогда не соответствовали коду), Move-блок, strategy-таблица; 03-null.md — @pool → `Foo *` bare pointer 8 байт (было 16: bool+ptr+idx); 15-decorators(-reference).md — описание №8 и таблицы.

**Тесты:** representation-only — кейсов не добавлено, форма пинируется регеном: 24/27 goldens 14-stdlib/pool обновлены (expected.out не тронуты — runtime-семантика сохранена). Полный корпус: все 16 секций + book ✓, 2628 passed / 0 failed (прогон (29) в INDEX.md).

---

## §58. #399 stage 2 — drop()/death points матрица + @alloc (2026-12-16)

Дизайн-док §5.2 + §3.2: `packages/spec/design/allocator-attribution.md`. Пять шагов = пять коммитов:
4386cd0a (drop-стейтмент), 627f9b5d (pool dtor), 2db3fd62 (pool new зеркалит heap),
e5060c6d (drop-on-overwrite), 945228a3 (@alloc). Тесты: 14-stdlib/drop-matrix (16) +
14-stdlib/alloc-universal (12); спека — 07-classes-ownership.md (разделы drop-on-overwrite
и @alloc), 15-decorators.md + reference (№11).

### 1. `drop(x)` — универсальный ownership-стейтмент (шаг 1)
`drop(x)` для heap- и pool-владельцев: heap → `if (x != NULL) { tsc_free(x); }` + `x = NULL`;
pool → `X_drop(x)` (self-guarded: NULL-безопасен внутри). Consume-семантика: `sym._moved = true`
→ чтение после = E002. Гейты E416: `drop(x.f)` (поле — не владелец), `x.drop()` (метод-форма),
void-позиция (`if (drop(x))`), read-after в том же выражении. `drop` как Ident в expr-позиции —
обычный идентификатор (не резервированное слово).

### 2. Pool `X_drop` = деструктор + слот (шаг 2)
`X_drop` сначала выполняет dtor-строки класса (string-release и т.п.), потом высвобождает слот
(сброс бита `_x_pool_mask`). До stage 2 сбрасывался только бит — деструктор полей не звался.
Ленивая генерация `ctx._ensurePoolDrop(cls)` на каждом call-сайте (assign.ts ×3, stmt.ts scope-exit).

### 3. Pool `new` зеркалит heap (шаг 3)
Ctor вызывается ВСЕГДА, включая zero-arg (`new P()` при `constructor()` — дыра stage 1
`hasCtor && args?.length > 0` закрыта), + fresh-slot: каждый new берёт свободный слот
(`*_pool_N = (X){0};` обнуление перед ctor), повторный new без drop не переиспользует занятый.

### 4. Drop-on-overwrite — смерть старого значения (шаг 4)
Каждое переприсваивание owner-локали = death point старого значения. Три формы, все в assign.ts:
`h = new X()` (Edit C: drop-old ПОСЛЕ RHS-строк — alloc new → drop old → store, паритет с
`_handleHeapFieldAssign`), `h = null` (Edit A: pool → `X_drop`, heap → NULL-guarded
`_heapDeathDrop` + `= NULL`; scope-exit auto-drop затем no-op'ает на NULL), `b = a` move
(Edit D: drop старого значения назначения до приземления moved-in указателя).
**ПОРЯДОК pool ≠ heap — осознанный:** pool освобождает старый слот ДО RHS-строк (Edit B —
конечный ресурс: reassign последнего занятого слота не должен давать pool-full), heap —
RHS-first (бесконечный ресурс, зеркалит field-assign интерцептор).
**Маркеры владения:** heap — `sym._isHeap` (ставится в `define()` только при `!info.isPointer`;
fn-параметры определяются `isPointer: true` (func.ts) → не флагуются → не владельцы); pool —
реестр `cls._isPool` + явный `!sym._isFnParam` (параметр pool-класса имеет ctype `X *`, но
владение у caller'а). Pool-локали регистрируются в `_currentBlockPoolVars` только в vardecl.ts
(3 сайта) — auto-drop на scope-exit (stmt.ts): обратный порядок, `_moved`-skip, heap с
NULL-guard, pool через `X_drop`.

### 5. `@alloc(strategy: "heap"|"pool", size?, name?)` (шаг 5)
Универсальная форма оси аллокации, десахарится в сахар ДО всех проверок — нисходящие гейты
(E301 static, E412 exclusivity/наследование, `_emitPoolClass`) не знают про @alloc.
- **Парсер (общий механизм):** в `parseDecorators()` после LPAREN — lookahead IDENT+COLON →
  named-аргументы пакуются в ОДИН синтетический ObjLit-арг (`@alloc(strategy: "heap")` →
  `args=[{kind:'ObjLit', props:[{key:'strategy',…}]}]`). Механизм общий: любой декоратор может
  получить named-аргументы; consumer читает через `ctx._allocNamedArgs(dec)`.
- **Кодген-хелперы (единый источник истины, codegen.ts):** `_allocNamedArgs(dec)` — props
  синтетического ObjLit; `_allocStrategy(dec)` — строка strategy или null; `_isHeapAlloc(decorators)`
  — true для `@heap` ИЛИ `@alloc(strategy:"heap")`. Подключены в new-expr.ts и program.ts
  (статические промоуты) — сахар и @alloc не расползаются.
- **Валидация + десугар (class.ts):** до поиска sugar-декораторов: @alloc+сахар → E412,
  позиционная форма → E412, нет strategy → E412, heap+size|name → E412, pool без size → E412,
  pool+name → E412, arena без name → E412, arena → E412 «arrives in stage 3», unknown strategy →
  E412. Затем `desugaredHeap = {name:'heap'}` / `desugaredPool = {name:'pool', args:[sizeArg]}`
  → `poolDec`/`heapDec` fallback на десугар. E301-гейт @alloc-aware: отдельное сообщение
  «use @alloc(strategy: "pool", size: N)…».

### Готчи
- Golden `14-stdlib/heap/desktop-heap-null` пинил утечку (`h = null` без death-drop) — реген
  обязателен при изменении точек смерти; [R]-тесты с `tsc_debug_live_heap()` ловят это рантаймом,
  c-compare — только формой.
- `gen-expected.mjs` для НОВЫХ тестов запускать из `packages/tests` (`cd packages/tests &&
  node gen-expected.mjs <dir>`), иначе путь к компилятору не резолвится.
- Named-args парсера: `peek()` доступен в parseDecorators — lookahead не съедает токены;
  синтетический ObjLit не является валидным expr для ЭМИССИИ (декораторы не эмитятся) — только
  для чтения хелперами.
- Drop-on-overwrite НЕ распространяется на поля (field-assign имеет собственный интерцептор
`_handleHeapFieldAssign` #359 п.2) и на элементы массивов — только целые owner-локали.

### Граница stage 2 (→ stage 3)
Арены — реализованы в stage 3 (`@arena(name)` / `@alloc(strategy: "arena", name: …)`) — см. §59.

---

## §59. #399 stage 3 — Arena: stdlib value + `@arena(name)` + death-семантика (2026-12-16)

Дизайн §4/§6 + арена-колонка §5.2 (`packages/spec/design/allocator-attribution.md`).
Три шага = три коммита: bf4d61a9 (stdlib Arena value), 5f5cf5c5 (`@arena(name)` + @alloc-desugar
+ П6-фикс double-eval ctor-args), 17db467c (drop-matrix арена-колонка). Тесты: 14-stdlib/arena (15),
alloc-universal состав обновлён под арена-strategy (позитив alloc-arena + no-name), heap/pool
+1/+1 (string-ctor-arg), drop-matrix 16→21; спека — 14-stdlib.md (Arena), 07-classes-ownership.md
(@arena), 15-decorators{,-reference,-overview}.md (№12).

### 1. stdlib Arena value (шаг 1)
runtime.h: `Arena {uint8_t *_start; size_t _cursor, _cap;}` + inline-хелперы
`tsc_arena_new(cap)` (malloc-бэкер, попадает в `tsc_debug_live_heap`), `tsc_arena_at(buf,cap)`
(BSS-обёртка без malloc), `tsc_arena_alloc` — bump с выравниванием `2*sizeof(void*)`,
OOM → `panic[E403]` + abort, `tsc_arena_reset` (cursor=0), `tsc_arena_used`. Блоки НИКОГДА не
освобождаются по-одиночке — reset откатывает курсор (design §4). `Arena.new(N)` в builtin.ts:
дефолт — `tsc_arena_new`, `allocator:'static'` → E301 при не-литеральном N, иначе
`static u8 _arena_N_buf[N];` + `tsc_arena_at` — арена работает и на static-плече без heap.
Методы: reset()/used() на value-локали → `&x`; `Mut<Arena>`/`Ref<Arena>` — уже указатели
(`Arena *`/`const Arena *`), без address-of; by-value параметр `.reset()` → E412 (копия),
`Ref<Arena>.reset()` → E412 (const). infer.ts: `Arena.new` → `'Arena'`, `used` → `size_t`;
vardecl.ts: `'Arena'` в suppressConst-список (reset мутирует — const-локаль не собиралась).

### 2. `@arena(name)` — representation reuse (шаг 2)
Класс с `@arena(name)`: `_isHeap = true` ОСТАЁТСЯ (ctype `X *`, доступ `p->f`, move/E002,
маркеры владения §58) + `_isArena`/`_arenaName`. Смерть = `X_free(ptr)` БЕЗ освобождения блока
(блок живёт до reset); POD-класс → `_heapDeathDrop` → null → ноль инструкций. new-сайт
(new-expr.ts): лексический резолв name — локаль `Arena` → `&x`; `Mut<Arena>`-параметр → `x`;
by-value-параметр / `Ref` / имя не найдено / не-арена → E412 (точные тексты в спеке);
`(X *)tsc_arena_alloc(&x, sizeof(X))` + ctor-вызов как у heap. OOM → panic E403 внутри
runtime-хелпера — в отличие от pool нет E415/throws-пути. Каскады: nullable-поле и элемент
массива наследуют арену-владение → `X_free` без free. Валидация: E412 bare/без имени,
×`@heap`/`@pool`/`@struct`, наследование, by-value-параметр; W015-список пополнен.
`@alloc(strategy:"arena")` десахаривается в `@arena(name)` до всех проверок (name обязателен).

### 3. П6-фикс double-eval ctor-args (бонус шага 2)
`argsToC` (method-dispatch.ts) вычисляет аргументы ОДИН раз: runtime-строки хойстятся в
`_arg_N`-темпы + `_pushPostStmtCleanup(tsc_string_release(_arg_N))`; ctor берёт String по
borrow и retain'ит. НО ветки heap/pool/arena в new-expr.ts ПЕРЕ-маппили `node.args` через
exprToC → вторая оценка: сеттер ctor'а retain'ит инлайн-копию, released бывает только темп →
+1 живая строка на каждый runtime-string ctor-аргумент (ловилось как arena/class-string-dtor
strings=1 — баг существовал ДО stage 3). Фикс: все три ветки переиспользуют готовый `argsC`
(паритет со stack-веткой). Pool failure-ветка: `_arg_N`-хойсты сделаны ДО alloc, их
post-stmt release оказался бы после `goto cleanup` → копия `_postStmtCleanups` эмитится
ВНУТРИ `if (tmp == NULL) {…}`, нормальный flush обслуживает success-путь — каждый release
ровно один раз на путь (безопасно: единственный другой pusher — затирание move-источника в
codegen.ts — срабатывает ПОСЛЕ rhs-оценки). ЕДИНСТВЕННОЕ исключение — `new Error(...)` в
expr-позиции (new-expr.ts): инлайн-оценка нагружена — `.message` хранит свежую строку БЕЗ
retain, передача released-темпа дамгла бы. Реген goldens: 04-ownership/clone/heap-method-clone.

### 4. Drop-matrix арена-колонка (шаг 3)
§5.2 колонка закрыта [R]-тестами: explicit drop POD (ноль инструкций, bump НЕ откатывается —
`used() > 0` после), drop с string-деструктором (`X_free` → release, блок живёт), reassign
(смерть старого значения до въезда нового), `p = null` (death point), E002 read-after [E].

### Готчи
- `tsc_debug_live_strings()` НЕ считает STR_LIT-статические литералы — метки в leak-пробах
  обязаны быть runtime-concat (`"o" + "ne"`); литеральные метки делают тест вакуумным
  (нашлось уже в трёх готовых арена-тестах).
- Ручной gcc сгенерированного C в этом Git Bash молча exit-1 без вывода (MSYS2-обёртка нужна
  только раннеру) — верификация через runner/goldens, не ручную компиляцию.
- Arena-стратегия в @alloc: name обязателен, `strategy:"arena"` без name → отдельное E412
  сообщение с подсказкой `@alloc(strategy: "arena", name: "frame")`.


---

## §60. #399 stage 4 — спека: Allocation Strategy = representation `X*` + source (2026-12-16)

Docs-only этап (design §11 п.4), код/тесты не тронуты. Итог:
- `07-classes-ownership.md` Allocation Strategy переписан как ДВЕ ОСИ: (1) представление+владение
  (value по умолчанию; heap/pool/arena → единый owning `X*`, NULL-or-owns, pointer-copy move,
  деструктор в каждой точке смерти), (2) источник байтов (таблица heap/pool/arena: аллокация /
  освобождение блока / исчерпание). Ядро: «деструктор — всегда, память — по стратегии источника»;
  нейминг-протокол drop (владение) vs reset (ресурс арены); @alloc — универсал, сахара zero-breaking;
  гейт = capability (heap → E301 на static), арена имеет static-плечо `Arena.new(N, allocator:'static')`.
  Удалены до-#399 артефакты: «Платформа не меняет аллокацию класса» и принцип 5 «@heap — реализовано».
- `15-decorators-overview.md`: +строка `@alloc(strategy, size?, name?)` в Class decorators (был пробел).
- Матрица смерти §5.2 и кросс-осевые контракты §7 в спеке — ссылками на детальные разделы
  @pool/@arena (они актуальны со stage 2/3, не переписывались).
- Book: глава «Источники аллокации» — ТОЛЬКО через book-процесс с пользователем
  (book/AGENTS.md: не автономно); TOC не трогать до обсуждения. Чекбокс «Этап 4» в #399
  не отмечен до book-главы.
- Дополнение (решение пользователя, после cdc30c18): дизайн-док — НЕ канон. Сводная матрица
  точек смерти {источник × форма} внесена в Allocation Strategy спеки (канон — спека,
  покрытие — `14-stdlib/drop-matrix`); приоритет спеки над дизайн-докой зафиксирован в шапке
  дизайн-дока («при расхождении приоритет у спеки»). Book-глава 15.13 → #400.

## §61. #398 Ф2 — promise-guard: диагностика вместо молчаливых дыр (2026-12-16)

Ф1 (канон: promise = запись compile-time реестра, lazy-старт на первом await) закрыл
дизайн; Ф2 превратила молчаливые дыры в E415. Итог:
- **Guard A (callToC, call-dispatch.ts):** вызов async-функции вне await-таргета и вне
  stored-декларации → E415. Ключ — `_asyncFuncNames` (pre-scan в visitProgram ДО всех
  фаз: Phase A.0 funcRef-VarDecl'ы обходятся раньше эмитции функций, `_asyncFuncs` тогда
  пуст — p08-кейс). Легальные пути (deferred registry, Promise.all items) callToC не проходят.
- **Bail-диагностика (async-emit.ts, бывший молчаливый `if (!canEmitPoll) return;`):**
  unknown await-таргет → E415 с resolution-driven текстом: stored-промис как функция /
  alias / sync-функция / неразрешимое имя. ISKEY: `_checkAwaitTarget` при этом НЕ
  достигается (poll-тело не эмитится) — guard обязан жить в bail-сайте. `awaitNode`
  пробрасывается через `AwaitStateField` (scan.ts). Declare-функции с Promise-возвратом
  (FFI, state-struct тест) — легальны, молчаливый skip сохранён до Ф3 (eager-зона).
- **Per-invocation rule (scan.ts `_checkDeferredPromiseSingleUse`):** каждый stored-вызов
  потребляется ровно один раз (прямой await ИЛИ item комбинатора); повтор → E415.
  Проверка ДО эмитции (registry заполнен сканом), walker = обход `_collectAwaitStates`.
  ВАЖНО: марку нельзя ставить в `_awaitInfoOf` — он зовётся многократно на один await.
- **Guard C:** `.then/.catch/.finally` на stored → E415.
- **Тексты:** `new Promise<T>()` с typearg → E415 not-supported-yet (раньше ложный E120
  «requires a type argument»); без typearg — E120 как в TS. E112 «got Promise_f64» на
  eager-await → E415 «eager zone not supported yet» (значение и ЕСТЬ промис — старый
  текст противоречил сам себе).
- Тесты: `10-async/promise-guard/` 11 [E]-кейсов. Регресс: все 16 секций + book зелёные,
  10-async с gcc 175 passed. Спека: 10-async.md «Правила await» + «Ограничения»
  (repeat-await = per-invocation E415, было «перезапускает, не кэшируется»).
- Ф3 закрыт полностью (eager await — §62, executor — §63, stored-алиасы — §64,
  eager-items в Promise.all — §65). Ф4 закрыт (async-методы #382 — §66). Sleep остаётся
  desktop-стабом (real timer — рантайм-пункт эпика).

## §62. #398 Ф3/1 — eager await: Promise.resolve value extraction (2026-12-16)

Легализация await на eager-промисах по канону Ф1 («await на ready-промисе — no-op переход»):
`const p = Promise.resolve(42); const v = await p` → значение извлекается на месте, БЕЗ
`_await_N`-слота, БЕЗ case-перехода, БЕЗ `actx.awaitIdx++` — тело остаётся в том же case.
Прямая форма `await Promise.resolve(42)` ≡ `42`.

- **Модель значения:** `Promise.resolve(v)` эмитится resolved-структурой —
  `self->p = (Promise_i32){ ._done = true, ._result = (int32_t)42, ._ok = true };`
  (callToC compound literal), `Promise.reject(e)` — `._done/_ok=false/_error`-формой.
  Await на eager = чтение `._result` на месте (`int32_t v = self->p._result;`).
  Идемпотентно: repeat-await легален (значение, не consumable-вызов).
- **Реестр `_eagerPromises`** (`Map<name, {promiseType, inner, rejected?}>`, поле кодгена
  рядом с `_deferredPromises`, clear на `_emitAsyncFn`): заполняется ТОЛЬКО сканом
  resolve/reject-инициализаторов VarDecl. WHY реестр, а не ctype: `Promise_i32` не отличает
  resolve/reject/executor/param — все одной формы; await-легальность знает только реестр.
- **Разделение задач (scan.ts):** resolve-инициализатор регистрируется eager; reject —
  регистрируется с `rejected:true` (await → E415 reject-текст); `new Promise<T>(executor)` —
  типизируется для frame-поля, но НЕ регистрируется (await остаётся E415 — Ф3/2).
  Annotation-wins: `const p: Promise<i32> = Promise.resolve(7)` — typeAnn контекстно
  типизирует литерал (TS-семантика); голый `7` вывелся бы f64 (defaultNumber) и разъехался
  бы со scan/emission. Reject аннотацию игнорирует (err-сегмент структурен).
- **Slot-sync (КРИТИЧНО):** `_collectAwaitStates` скипает eager-виды (`continue` на
  `ai.kind === 'eager' | 'eager-direct'`) ↔ эмиссия eager-пути не двигает `actx.awaitIdx`.
  Скан и эмиссия обязаны считать слоты одинаково — eager-awaits НЕ занимают слоты
  (проверено eager-between-awaits: слоты 0,1 только у реальных work()-await'ов).
- **`_awaitInfoOf` (helpers.ts)** — новые виды: `eager` (Ident → registry lookup, не-rejected)
  и `eager-direct` (Call `Promise.resolve(...)` → args прокинуты). Хелпер мультиплексный
  (scan/check/emit зовут повторно) — чистый запрос, без маркировки.
- **Типовая арифметика — общий `_promiseCtorInfo(ctx, call)`** (emit-helpers.ts, вызывают
  scan/callToC/vardecl): typeArgs живут на CALL-узле, не на callee; resolve выводит inner
  из типа аргумента (`_preScanTypes` → lookup → infer), reject — из typeArg + errType.
- **`_expectedType` расширен на `Promise_`:** цель присваивания (frame-поле/аннотация)
  побеждает re-inference в callToC — закрывает расхождение scan vs emission inferType
  (как ранее Array_).
- **Typedef pre-emission:** тайпдеф Promise_ обязан выходить ДО state-структуры, поле
  которой его использует — ветка в sFields-цикле `_emitAsyncFn` (зеркало Array_-паттерна).
  В Ф2 не всплывало: все eager-сценарии были [E].
- **Гейты:** eager-пути в `_checkAwaitTarget` (Ident → registry-check ДО generic-`Promise_`-E415;
  Call Promise.reject → E415), VarDestructArr теперь зовёт `_checkAwaitTarget` + свой
  eager-E415 (была generic-тихая дыра `const [x] = await unknown()`), ExprStmt-eager = no-op.
  Executor-await в async-контексте ловится construction-E415 из new-expr РАНЬШЕ await-проверки
  (маршрут через `_selfE`) — текст construction-диагностики точнее, тест на него и пинится;
  registry-less Ident-текст остаётся defense-in-depth.
- **E019 бесплатно:** borrow-across-await keyed на awaitStatesCount — eager-awaits исключены
  (нет точки suspension) — семантически корректно без отдельного кода.
- Тесты: `10-async/eager-await/` 11 кейсов (6 [R] C-вывод + expected.out, 5 [E]); удалён
  легализованный `promise-guard/err-await-eager-promise`. Регресс: все 16 секций + book,
  10-async 185 с gcc (+1 skip окруженческий). Спека: 10-async.md — bullet-замена в
  «Правилах await» + раздел «Eager promises» (annotation wins, repeat-await, direct-форма,
  ExprStmt-no-op, destructure-E415, ограничения reject/executor/registry-less).
- Ф3 закрыт: eager-items в Promise.all — Ф3/4, см. §65. Ф4 закрыт: async-методы (#382) — см. §66.

## §63. #398 Ф3/2 — синхронная executor-модель `new Promise<T>(executor)`

Executor выполняется в момент конструкции (JS-семантика): стейтменты тела инлайнятся
в точке декларации (async — в poll-шаг, sync — в тело функции), а вызовы
`resolve(v)`/`reject(e)` перехватываются и становятся присваиваниями ready-структуры
в цель. Легаси-statics (`_lambda_N_result/_done` + глобальные `_resolve/_reject`)
удалены — их баги: значения переживали повторную конструкцию в цикле (stale) и финальный
литерал хардкодил `._ok = true` (reject врал). Слот-sync-инвариант Ф3/1 сохранён:
эмиссия executor-промисов не двигает awaitIdx для eager-видов.

- **`_promiseExecutorInfo(ctx, node, annPromiseType)`** (emit-helpers.ts) — чистый
  мультиплексный запрос (как `_promiseCtorInfo`): escape-скан + settle-решётка +
  типизация. Потребители: scan.ts (регистрация), async-stmt.ts/vardecl.ts (эмиссия).
- **Escape-скан:** settle-параметры легальны ТОЛЬКО как callee Call, являющегося целым
  ExprStmt (allowedCallees по identity, pre-order flatten БЕЗ спуска в nested-функции);
  прочее Ident-упоминание → E415 (capture). Await/Throw в теле (включая nested-функции —
  ловит захват в замыкание) → E415. Консайс-стрелка `(r) => r(42)` нормализуется в
  одиночный ExprStmt.
- **Settle-решётка** `{res,rej} × {always,maybe,never}`: ExprStmt-settle-call → always;
  if/else → join рук (оба resolve → always), if-без-else → maybe; Return/Break/Continue
  → exit (последующий always → maybe); циклы с settle → maybe; последовательность —
  второй settle-потенциал после definite понижает до maybe. Понижение вместо E415 —
  осознанно (П2): расхождение JS first-wins vs C last-assignment ненаблюдаемо, пока
  значение нельзя await'нуть. Классификация: res=always → `resolve-always` (реестр
  `_eagerPromises` eager — await'абельно); rej=always → `reject-always` (реестр
  rejected, await → E415); прочее → maybe (конструкция легальна как pending-значение,
  без реестра — await → registry-less E415).
- **Типизация:** typeArg > annotation (`Promise_`-префикс через `_arrIdentToCType`)
  > E415 cannot-infer; `Promise<void>` → E415 (нет stored-значения). err-сегмент — тип
  первого прямого reject-аргумента (RAW в конец promiseType: `Promise_i32_int32_t`;
  без аргумента — `TscError`), срез в sFields-цикле Ф3/1 продолжает работать.
- **`ctx._executorTarget`** (слот на codegen): `{target, promiseType, inner, errCType,
  resolveParam, rejectParam}` на время эмиссии тела; перехват в начале `callToC`
  (call-dispatch.ts) — ДО async-fn-guard (settle-параметры лексически scoped),
  `ctx._expectedType = inner|errCType` вокруг аргумента → контекстные касты. Имена,
  продвинутые в state, в теле резолвятся в `self->…` штатно.
- **Эмиссия:** async (`_emitAsyncRegStmt` VarDecl) — typedef-страховка, затем
  `self->p = (Promise_T){0};` (явный zero — повторная конструкция в цикле не видит
  прошлый settle), тело рекурсивно `_emitAsyncRegStmt`, снятие слота, `ctx.define`.
  Sync (vardecl.ts) — `Promise_T p = {0};` + `ctx.visitStmt` по bodyStmts.
  Expression-позиция `new Promise` → E415 stored-only (new-expr.ts, E120 удалён);
  без executor → E415 executor-required (пины promise-guard обновлены). Registry-less
  await-текст дополнен executor-формой.
- Тесты: `10-async/promise-executor/` 10 кейсов — 5 [R] (resolve-stored, side-effects,
  if-else-both-resolve, loop-reexec — пин отсутствия stale-statics, annotated —
  annotation-wins) + 5 [E] (reject-await, conditional-resolve — пин registry-less,
  captured-resolve, await-inside, expr-position). Регенерирован golden
  `promise/manual-promise`; удалён легализованный `eager-await/err-executor-await`.
  Регресс: 16 секций + book, 2708 green (прогон (33)). Спека: 10-async.md —
  «Создать Promise<T> вручную» = синхронный executor (пример + C-вывод + правила
  типизации + ограничения E415 + «Отложенная модель (будущее)» для callback-API).

## §64. #398 Ф3/3 — stored-алиасы Promise (`const a = p; await a`)

Алиас = честная struct-копия (`self->a = self->p;`) + копия записи реестра корня.
Ключевой дизайн-ход: НЕ трогать await-механику — гейты (`_checkAwaitTarget`),
extraction (`_awaitInfoOf` → `self->a._result`), typedef, single-use читают
реестр, а запись у алиаса теперь есть. Все модели покрыты одним механизмом:
eager (`Promise.resolve`), executor (resolve-always), deferred (stored call).

- **Скан (scan.ts `_scanAsyncBody`):**
  - reassign-коллектор до walk: generic deep-walk по всему body собирает
    `Assign op='=' left:Ident` в ЛЮБОЙ позе (ExprStmt, For.update, вложенные).
    Переприсвоенный алиас НЕ регистрируется / дропается из deferred →
    registry-less E415 (честно: копия могла получить другое значение).
    Корневое переприсвоение — pre-existing поведение, вне скоупа (дропаются
    только записи с aliasOf).
  - Ident-init ветка в ct-цепочке (после typeAnn): `ct = preScanTypes.get(init)`
    — закрывает ЛАТЕНТНУЮ ДЫРУ класса целиком: скан идёт до символов,
    inferType(Ident) = int32_t → `const int32_t a = self->p;` + `a._result` =
    invalid C (вскрыта на классах/строках тоже, не только промисах).
    Аннотация по-прежнему выигрывает (ветка выше).
  - eager-кандидаты (`eagerAliasCandidates: alias → src`) копятся в walk,
    регистрируются ПОСЛЕ walk (reassigned полон только тогда); цепочки
    (`c=b, b=a`) разрешаются циклом до корня; запись = `{...rootEntry}`
    (inner-тип, rejected-флаг наследуются).
  - deferred-алиасы регистрируются В walk (справа от stored-call ветки):
    `{...entry, aliasOf: src}` — `_awaitInfoOf` при скане последующих
    await'ов уже видит их; поля/эмиссии нет (как у stored-call).
- **ГОТЧА (цепочки):** во время walk `_eagerPromises` содержит только КОРНИ —
  кандидат-условие `has(init.name) || eagerAliasCandidates.has(init.name)`:
  иначе `const b = a` (a сам кандидат) не регистрировался → E112 int32_t на
  `await b` (поймано alias-chain в красной фазе).
- **ГОТЧА (inferType конструкторов):** inferType(Call Promise.resolve) даёт
  тип АРГУМЕНТА (int32_t/f64), НЕ Promise_; fallback eagerEntry в
  `_emitAsyncRegStmt` VarDecl-эмиссии был только при falsy ct →
  `define(p, 'int32_t')` протекал в алиасы → err-alias-reassigned давал E112
  вместо registry-less E415. Фикс: eagerEntry побеждает inferType безусловно
  (typeAnn по-прежнему выше) — комментарий там это и декларировал.
- **Канонизация single-use:** `_checkDeferredPromiseSingleUse.canonOf` идёт по
  aliasOf-цепочке до корня (запись может быть удалена reassigned-дропом —
  guard `has(aliasOf)`); `await q; await p` = double-run ОДНОГО вызова → E415
  с именем корня и его callName.
- **Эмиссия:** deferred-алиас VarDecl скипается (async-stmt deferred-skip
  расширен на `init Ident`); eager-алиас — generic promoted path: поле кадра +
  `self->a = self->p;`, await = `self->a._result` (слот-sync Ф3/1 не тронут —
  eager-виды слотов не занимают).
- Тесты: `10-async/promise-alias/` 10 кейсов — 6 [R] (alias-basic/chain/
  executor/let/no-await — пин `._result`-чтения копии/deferred) + 4 [E]
  (reassigned — registry-less, rejected — наследованный reject-E415, pending
  executor-алиас, deferred-double — канонизация на корень). Регресс: 16 секций
  + book, 2718 green (прогон (34)). Спека: 10-async.md — алиасы в «Правилах
  await» + Stored (канонизация per-invocation) + Eager (struct-копия,
  идемпотентность, let-эквивалентность) секциях + registry-less-список.

## §65. #398 Ф3/4 — eager-items в Promise.all (2026-12-16)

Микс eager-промисов (`Promise.resolve` direct / stored / алиас) с async-вызовами в
`Promise.all([...])`: eager-айтем НЕ занимает state-слот — значение извлекается в
точке unwrap (инлайн-литерал / `p._result`), саб-айтемы (прямые/deferred вызовы) —
слот + poll как раньше. Все-eager группа = ноль слотов и ноль transition (await не
может приостановиться) — семантика Ф3/1, расширенная на группы.

- **Развязка slot/position — карта `slotOf: number[]`:** три формы эмиссии группы
  (VarDecl-bind, destructure, ExprStmt) адресовали слоты позиционно `baseIdx + j`,
  а `actx.awaitIdx` двигается только саб-айтемами → eager-дыры сдвигают индексы
  (poll/fail-fast/unwrap читали бы чужой слот). Лечение: `slotOf` заполняется в
  init-цикле (-1 = eager-дыра); poll / awaitMeta / fail-fast autoprop / divert /
  unwrap / throws-check ходят через неё. race/any doneConds и allSettled не тронуты
  (eager туда не доходит — валидатор).
- **ГОТЧА `_collectAwaitStates` (scan.ts):** резервирует state-поле на каждый item;
  eager без скипа = десинк имён полей vs эмиссия + мусорное `null_state`. Guard:
  `if (ai.kind === 'promise-all' && _eagerItemInfo(ctx, item)) continue;` —
  slot-sync инвариант Ф3/1 продлён на группы. Аналогично tuple-valTypes в скане
  и bind-эмиссии: саб-айтем → Result/inner, eager → `eager.inner`, иначе null
  (heterogeneous-E415).
- **Хелперы (helpers.ts):** `_eagerItemInfo(ctx, expr)` — Ident → реестр
  `_eagerPromises` ({rejected, inner}), Call → `_promiseCtorInfo` (kind reject →
  rejected); `_eagerItemValueC(ctx, expr)` — Ident → `name._result` (promoted →
  `self->name`), direct → `ctx._selfE(arg)` / `'0'`.
- **Валидатор:** rejected eager-item (direct `Promise.reject` / stored / алиас) →
  E415 (ошибка eager-промисов = будущая error-model работа); race/any/allSettled с
  eager — старый generic E415 (расширен только Promise.all). Bare non-promise айтемы
  (TS auto-wrap) не поддержаны.
- **Гомогенность bind-формы:** равенство inner-типов всех айтемов; eager входит
  через inner (stored → entry.inner, direct → innerCType); het-mix i32/String →
  heterogeneous-E415.
- **Destructure-форма:** eager-позиция → локальная `inner name = rhs;` + define
  (promoted-цель → поле кадра), саб-позиция → как раньше.
- **All-eager группа:** `_emitAsyncTransition` только при наличии хоть одного
  саб-айтема.
- Тесты: `10-async/promise-all/` +10 кейсов — 6 [R] (mixed-destructure / mixed-bind /
  stored-mixed / mixed-stmt / all / mixed-try — eager-дыра между throws-айтемами в
  divert-режиме) + 4 [E] (reject-item, rejected-stored, race-eager — scope-guard,
  heterogeneous-mix). Регресс: 16 секций + book, 2728 green (прогон (35)). Спека:
  10-async.md — подраздел «Eager-items» в секции Promise.all.

## §66. #382 Ф4 — async-методы: state-машина `C_m` + `C *_this` в кадре (2026-12-16)

Async-метод класса компилируется в ту же state-машину, что свободная async-функция,
под mangled-именем `C_m`: struct `C_m_state` + poll `C_m_poll`; receiver — поле
кадра `C *_this` (после `bool _done`), вызывающая сторона пишет его ДО аргументов.
`this` в теле poll — алиас: `ctx.define('this', {ctype: 'C *', isPointer: true,
_cAlias: 'self->_this'})` в pushed scope вокруг scan+эмиссии (механизм `_cAlias`
существующий). Receiver — заимствование, в cleanup-набор кадра НЕ входит.

**Точки реализации (7):**

- **decorators.ts `emitMethod`** — async-ветка до общего пути: E412-гейты форм
  объявления (`static` / `new` / `move` / `implements`), синтез FuncDecl
  `{name: 'C_m', params, returnType, throwsTypes, body}` → `ctx.emitAsyncFunc(node,
  {thisClassName})`, регистрация MethodInfo c `isAsync: true` в
  `cls._methodNames` (retType/params сохранены — читается method-dispatch).
- **async-emit.ts `emitAsyncFunc`** — опц. параметр `thisClassName`: поле
  `C *_this` в sFields; `this`-define в scope (4 exit-точки popScope).
- **helpers.ts** — `_asyncMethodReceiver(ctx, callee)`: `this` → lookup-алиас;
  Ident-объект → sym.ctype ?? `_preScanTypes` (обратный порядок Ph.A/B!),
  `C *` → base, value-класс → `&base`; promoted-поле → `self->name`;
  проверка `_asyncFuncs.has('C_m')` + `_userClass`. Только Ident/`this` receiver
  (Member/Index/Call → null → E415). `_awaitMethodCallName` поверх него;
  `_awaitInfoOf` Member-маршрут после free-fn чека (thisC в AwaitInfo);
  **pull-гейт** в `_awaitInfoOf`: метод (Phase A) await'ит свободную async-фн,
  которая ещё не эмиттирована (Phase B source order) → `ctx.tryPullPendingFunc(callee)`
  — зеркало Ident-hoisting #295 v2a.
- **async-stmt.ts `copyAwaitArgs`** — `self->_await_N._this = <thisC>;` ДО
  аргументов; `copyAwaitItemArgs` Member-айтемы → `_awaitInfoOf` + copyAwaitArgs.
- **method-dispatch.ts** — E415 на вызов async-метода без await (`isAsync` во
  всех трёх диспетчах: heap/pool/stack).
- **codegen.ts** — обёртка `emitAsyncFunc(node, opts)`; `MethodInfo.isAsync?`.
- **helpers.ts `_awaitItemCallNameResolved`** — единый резолвер имени айтема
  группы: `_awaitItemCallName ?? _deferredCallName ?? _asyncMethodCallName` —
  одно расширение дало async-методы в items ВСЕХ комбинаторов
  (all/race/any/allSettled + destructured). Готча: `_validatePromiseGroupItems`
  обязан звать именно этот резолвер (инлайн первых двух — E415 на method-айтеме).

**Границы:** E412 static/move/iface/ctor (тексты с причиной «не лезет в модель
`_this`-указателя»); E415 call-without-await / stored `const p = c.m()` /
sync-метод await / сложный receiver (`box.item.m()`, `xs[0].m()`, `.then`-цепочки —
старый кейс err-then-chain-direct переписан под новый текст). W006-рекурсия
`this.m()` НЕ ловится (анализ смотрит на callee-Identifier, не Member) — известная
граница. throws работает штатно (Result-слот кадра + divert).

**Тесты:** `10-async/async-method/` 11 кейсов — 6 [R] (method-basic 42,
method-this 15, method-throws «caught», method-all 4, method-await-inside 6 —
pull-гейт, method-this-call 2) + 5 [E] (err-call-no-await E415, err-stored E415,
err-static-async E412, err-move-async E412, err-iface-async E412). Регресс: 16
секций + book, 2739 green (прогон (36)). Спека: 10-async.md — раздел «Async-методы»
+ правила await + пример bad3/bad4; INDEX.md — оглавление раздела 10 + корпус-строка
(10-async 164→225 догоняет Ф1–Ф3, Всего 2739).

## §67. #398 Ш1–Ш4 — доделка эпика: real sleep, FFI extern-poll, repeat-await slot-sharing, E-coverage (2026-12-16)

Четыре хвоста эпика «unify promise model». Ш1/Ш2 — новые механики (runtime +
codegen), Ш3 — TS-parity #383 (`await p; await p` легален), Ш4 — отрицательное
покрытие граней Ф2/Ф3/Ф4. Все 4 коммита STABLE, эпик закрыт.

**Ш1 — real sleep (71554cad, runtime.h):** `TscSleepAwaitable` += `double _t0`
(`tsc_performance_now()` при создании); poll-контракт зависит от шедулера:
`TSC_SCHEDULER_LIBUV` — неблокирующий elapsed-check (uv idle re-poll'ит, остальная
loop-работа живёт между проверками); кооперативный дефолт — блокирующий
`_tsc_sleep_block` остатка (Sleep с округлением ВВЕРХ — никогда не under-sleep;
nanosleep на POSIX); no-clock сборки (`TSC_NO_POSIX` && !_WIN32) — прежний
immediate-done stub (документированная деградация: performance_now там константный
0.0). `setTimeout`/`setInterval` остаются синхронными стабами (callback-API, нет
event loop после main) — граница задокументирована в 14-stdlib. Готча: под
TSC_EMBEDDED всё старое (AVR-таймеры вне скоупа Ш1).

**Ш2 — FFI promise await: extern-poll контракт (56e07062):** `declare`-функция с
`Promise<T>` — легальная цель await (route `kind:'extern'` в `_awaitInfoOf`,
helpers.ts): Promise by-value → poll = повторный неблокирующий вызов extern-функции
до `_done`. Эмиссия в VarDecl/ExprStmt await-ветках (async-stmt.ts) БЕЗ slot-init
(слот — value extern-функции): вызов в poll-case после transition; **args
пересчитываются на каждом poll** (контракт спеки — extern может хотеть свежие
аргументы). П6: удалён молчаливый skip unknown-await для declared Promise
(SILENT-BAD-C → честная эмиссия). Promise-typedef для await-слота эмитится ДО
state-структуры (порядок при declare ниже async fn). `Promise<void>`: typedef без
value-полей (void-поле — GNU extension, не C), `resultCType` undefined → без
VarDecl-unwrap (паритет с async-fn void-путём). Раннер: [F]-фрагменты проверяются
`gcc -c` compile-only — фрагмент без среды не резолвит extern-символы (линк-прогон
впервые реально звал бы httpGet). Тесты: state-machine/extern-await-stmt
(Promise<void> statement), extern-args-expr (2 аргумента-выражения), state-struct
переписан под полный poll-body (+retain/cleanup String-полей).

**Ш3 — repeat-await slot-sharing / идемпотентность (1ec4f4b3, TS-parity #383):**
`const p = a(); await p; await p` — легально, оба await'а читают ОДИН вызов
(settles once), как TS-объект. Механика: канонизация алиас-цепочки
`_storedCanonOf(ctx, name)` (helpers.ts) — `AwaitInfo.storedCanon`; канон →
единый state-слот `ctx._storedSlotOf: Map<string, number>` (заполняется ОДИНАКОВО
сканером `_collectAwaitStates` и эмиттером — оба прохода очищают в начале);
повторные сайты канона НЕ занимают слот/индекс. Гвард идемпотентности: `bool
_aw_started_N` в state-struct — ТОЛЬКО для канонов с ≥2 сайтами (`ctx._storedRepeat:
Set<string>`, сканер считает сайты; одиночный await инициализирует слот
безусловно → вывод C для существующих одиночных тестов байт-в-байт прежний —
регресс alias-deferred пойман и закрыт именно этим); guard `if
(!self->_aw_started_N) { init + copyArgs; flag=true; }` на КАЖДОМ сайте канона
(VarDecl-ветка — с `_emitAsyncTransition` внутри, ExprStmt — без: transition общий
после цепочки). Re-poll settled sub-machine безопасен: финальный case
исполняется повторно, retain/release аргументов сбалансированы внутри одного
выполнения (закреплено тестом repeat-await-string: второй concat создаёт новую
строку, старая уходит через release). Гвард single-use переписан
(`_checkDeferredPromiseSingleUse`, scan.ts): prior direct + new direct → легально;
ЛЮБОЕ item-вовлечение (в любом порядке, включая второй item из одной записи
`Promise.all([p, p])`) → E415 «already awaited — each stored call runs once;
store a new call ('const p2 = a()') to run it again».

**Ш4 — E-гвард покрытие + первый W006 (d0b83d44):** coverage-аудит граней Ф2/Ф3/Ф4
— 5 уже покрыто (.then-цепочки, не-call items, static/move/iface async-методы,
условный settle executor, Promise.reject eager), дыры закрыты: mixed-consumption
E415 оба порядка (err-item-after-direct, err-direct-after-item) + err-double-item
(`Promise.all([p, p])` — второй item одной записи). Первый [W]-кейс корпуса:
async/warn-async-recursion — W006 = warning на ЛЮБОЙ self-call в теле async fn
(`_hasSelfCall` в async-emit.ts); **диаграмма достижимости:** `await self()` →
E307 (await-циклы, program.ts pre-scan DFS), `return self()` → E415 (не-await
вызов async fn), единственная легальная W006-форма — self-call в
stored-декларации БЕЗ await (`const rest = loop(n-1);` — ленивый старт не
срабатывает). Warning-тест = [R]-набор (expected.c/out) + expected.warning (только
код `warning[W006]`; формат — 02-syntax/comparison/eq-coerce-bool-string).

**Тесты Ш1–Ш4 (+8):** timers/sleep-real-elapsed [R] (gcc, мерит elapsed),
state-machine/extern-{await-stmt,args-expr} [F]; promise-guard/repeat-await-string
[R] + перевёрнуты в [R]: promise-guard/repeat-await-stored, promise-alias/
alias-deferred-double (с новыми err-версиями под переписанный E415);
promise-guard/err-{item-after-direct,direct-after-item}, promise-all/err-double-item
[E], async/warn-async-recursion [W]+[R]. Регресс: 16 секций + book, 2747 green
(прогон (37)); 10:225→233. Спека: 10-async.md — раздел «FFI promises» (Ш2),
Stored promises — алиас-абзац + механика slot-sharing + переписанный E415-пункт
(Ш3); 14-stdlib.md — sleep-контракт + timer-граница (Ш1); INDEX.md — корпус-строки.
Граница W006: Member-self-call `this.m()` НЕ ловится (анализ смотрит callee-
Identifier — см. §66), known.

## §68. #401 — `@align(N)`: гейт выравнивания источника + выровненный static-плеча arena (2026-12-16)

Латентный UB из ишью: `@align(N)` на классе с косвенным источником байтов не
проверялся против физического потолка источника — компилировалось молча, UB на
первом обращении к полю. Выбран подход error-gate E412 (честный over-aligned
`aligned_alloc` — отложен до SIMD-спроса, зафиксирован в спеке).

**Анализ опроверг таблицу из ишью — pool БЕЗ гейта.** `@pool` размещает
слоты в BSS-массиве `static X _x_pool[N]` typedef'а X с
`__attribute__((aligned(N)))` — по C-стандарту объект-массив имеет выравнивание
типа элемента, а `sizeof(X)` кратен `alignof(X)` → КАЖДЫЙ `&_x_pool[i]`
выровнен на N. Потолка нет, любые @align легальны (тест align-pool-64:
`@pool(4) @align(64)` [R]). Гейт только для heap и arena.

**Гейт (class.ts, ветка `else if (alignDec)` после power-of-two):** heap —
`alignN > ctx._cap('max_align')` → E412 «exceeds what the heap source
guarantees: tsc_malloc blocks are max_align_t-aligned (16 on this platform);
use @pool(N) … or reduce @align»; arena — `alignN > ctx._arenaAlign()` → E412
(«tsc_arena_alloc rounds blocks to 2*sizeof(void*) …»). `_arenaAlign()` —
новый хелпер codegen.ts (после `_cap()`): `2 * this._ptrBytes()` (существующий
— НЕ дублировать, был TS2393). `@alloc(strategy: …)` десугарится в
@heap/@arena ДО проверки → покрыт тем же гейтом (тест
err-align-alloc-heap-exceeds).

**Новая capability `max_align`** (= `_Alignof(max_align_t)` аллокатора libc):
profile.ts `Capabilities.max_align?: number` + VALID_FIELDS; DEFAULT_MAX_ALIGN
= 16 в shared/defaults.ts (64-bit SysV/arm64); DESKTOP_CAPABILITIES; все 14
профилей: desktop/android/ios 16, arm 8 (AAPCS), ps2 8 (MIPS o32), wasm/wasm32
8, dos 4 (djgpp i386), genesis 2 (m68k), avr/avr-coop/avr-heap/nes/spectrum 1.
Тест per-ABI: err-align-heap-exceeds-arm (meta `{"profile":"arm"}`,
`@heap @align(16)` → «8 on this platform»).

**Попутно найден и закрыт реальный баг static-плеча arena (builtin.ts,
Arena.new):** буфер эмитился как `static uint8_t _arena_N_buf[cap]` — align 1!
Любой over-aligned @arena-класс в static-режиме получал невыровненные блоки.
Фикс: `__attribute__((aligned(2*sizeof(void*))))` (= `_arenaAlign()`), теперь
оба плеча дают одну гарантию (malloc-база ≥ max_align_t). Единственный
задетый golden: arena/new-static-bss (только атрибут в одной строке).

**Тесты (+8, 13-build 210→218, всего 2755):** err-{heap,arena,
alloc-heap}-exceeds + err-heap-exceeds-arm [E]; align-{heap,arena,
arena-static-ok,pool-64} [R] (последний — meta `{"allocator":"static"}`).
Готчи: regen.ts НЕ создаёт новые золотые (только обновляет существующие) —
новые [R] писались one-off скриптом compileTsc(input, metaToOpts(dir)) из
.tsc-tmp (удалён); pool-`new` в [R]-тестах требует top-level try/catch (E415).
Прогоны: alignment 16✓, arena+alloc-universal+drop-matrix 48✓, 07-classes
100✓, 04-ownership 236✓, полный 13-build 218✓ (4 старых skip), AVR/NES-сэмпл
4✓, typecheck/build green. Спека: 07-packed-align.md — раздел «@align(N) и
источники аллокации (#401)» (таблица гарантий + E412 + отложка aligned_alloc);
07-classes-ownership.md — потолок выравнивания + уточнение static-плеча;
13-platform-capabilities.md — поле max_align (таблица + desktop-блок);
CORPUS.md — 8 строк.

## §69. #404 — запись в элемент `arr[i]=v`: tsc_array_set_checked_<T>, fill-forward, E405-for-write, append-идиома (2026-12-16)

Проблема: индексное присваивание в owning-массив (`arr[i]=v`) проваливалось в
raw-slot формы (`&(arr.data[i])` для String/value-class, голый `arr.data[i]=v`
для POD) — length не рос (free-цикл не освобождал элемент, `arr.length` врал),
первая легальная запись в capacity-ctor массив освобождала НЕИНИЦИАЛИЗИРОВАННЫЙ
слот (UB на happy path), запись мимо capacity на runtime-индексе — тихий
buffer overflow. Плюс append-идиома `a[a.length]=v` на String-массивах
перехватывалась String slot-веткой assign.ts ДО push-пути — элемент терялся.

Механика:
- Интерцептор `codegen/misc/array-index-assign.ts` (`_tryArrayIndexAssign`),
  вызывается из assign.ts ДО всех специализированных веток. Захватывает
  Ident-base (ctype `Array_*`, не `*`-ref, не isFixedArray) и Member-base
  (inferType). Возвращает false → generic-путь (by-Ref параметр `Array_T *`,
  fixed `T[N]`, смешанный тернарник String RHS #396 — replace-only ветка).
- Эмиссия через `tsc_array_set_checked_<T>(arr, idx, val)`
  (`_ensureArraySetCheckedMacro`, helpers.ts ~560; зеркало get_checked):
  `i < length` → replace (releaseOld внутри макроса), `i == length && i <
  capacity` → write + length++ (fill-forward), иначе → E405 panic for write.
- RHS: темп `_tsc_tmp` + move-in; заёмный RHS (Ident/Member/Index,
  `_rhsIsBorrow`) → retain (String `tsc_string_retain`, value-class
  `_classRetainCalls`), fresh → без retain. Самоприсваивание
  (`arr[0]=arr[0]`, `arr[0]=arr[1]`) безопасно: retain в эмиссии строки ДО
  releaseOld макроса.
- ГОТЧА String releaseOld: free/push-макросы builtin-элементов (string, f64,
  i32, u8) живут в runtime.h, НЕ генерируются — роутинг releaseOld в
  `_ensureArraySetCheckedMacro` (зеркалит только генерируемые макросы) давал
  пустой `{ }` для String → replace не освобождал старый элемент (after=1 в
  зондах). Фикс: отдельная ветка `et === 'String'` →
  `tsc_string_release(_a_->data[_i_]);`.
- Append-идиома `a[a.length]=v` (детект `_sameExpr` — структурное равенство,
  НЕ exprToC-текст) → push-макрос для ВСЕХ типов элементов. W017 (#352)
  сохранён в ОБЕИХ ветках (`et === 'String' && ctx._isHeapStringInit(rhs)`);
  ГОТЧА: W017 стреляет только под static-аллокатором из meta.json
  (`{"allocator":"static"}`) — plain CLI-компиляция предупреждений не даёт.
- Ownership-якорь `_registerElemWriteCleanup` — зеркало .push()-пути
  (free на scope декларации, дедуп); скипы: promoted global / static array /
  fn param (#394 Ф2 — param-кадр уже владеет), Member-base (X_free-каскад
  владельца). Запись убивает `arrSym.arraySize` (compile-time размер
  устаревает).
- runtime.h `_tsc_arr_data_alloc` (desktop): `memset(p, 0, sz)` — zero-fill
  defence-in-depth: `new T[n]` рождается с length==n над нетронутыми слотами,
  первая запись берёт replace-путь (release старого слота) — мусорный
  String/class-указатель там был бы UB; нулевые слоты = безопасный дефолт
  (release no-op на zeroed String, X_free каскадит через NULL-поля).
  Embedded-макрос НЕ тронут (zero-cost; static pools рождены нулевыми —
  документированная граница). Zero-capacity сторы не считаются в
  `_tsc_live_array_buffers` (free-сайты гейтятся capacity>0 — призраки в зондах).

Тесты (+7, 08:283→290, 13:210→218, всего 2762): cap-index-fill-{i32,string,
class,field} [R] + append-at-length-string [R] + cap-index-replace-string [R]
+ cap-index-oob-write [E E405]. Лик-зонды `tsc_debug_live_strings()`
before/after=0; ГОТЧА тестов: native-пробы на верхнем уровне эмитятся в main()
вокруг probe() — порядок expected.out: before-строка ПЕРВАЯ, потом вывод
probe, потом after. 11 старых expected.c легализованы (shape-only: replace
на in-bounds записи, семантика та же): 08 {write, arr-index-assign-class,
clone-call, infer-return}, 04 {arc-clone-array-field, field-array-new-n,
array-elem-assign-fresh-rhs}, 05 borrow-after-loop-ok, 06
closure-capture-array-reference, 16 static-strings {warn-array-append,
warn-array-elem}.

Попутно вскрыты pre-existing баги (отдельные issues, НЕ #404):
- #407: `s + <fresh>` concat течёт — `tsc_string_concat` копирует байты и не
  освобождает операнды; в корпусе невидимо (concat-тесты на бессмертных
  литералах). Поэтому mk-хелперы в новых лик-тестах используют `s + "!"`
  (литеральные операнды), НЕ `s + i.toString()`.
- #408: `.push(mk(...))` двойное вычисление аргумента — temp `_arg_N` +
  инлайн re-eval + release темпа (side effects дважды).

Спека: 08-arrays.md — раздел «Запись по индексу» (контракт set_checked для
всех типов/баз + append-идиома + E405 + исключение #396); 08-arrays-
ownership.md — раздел «Запись в элемент: `arr[i] = v` (#404)» (пример C,
ownership-контракт RHS, роутинг releaseOld, cleanup-якорь, обходы
интерцептора, zero-fill note). §51: лакуна #394 закрыта, workaround «строить
массивы только через push» снят.

Follow-up: #405 (Array<Arc<T>> — чтение элемента даёт dot-on-pointer invalid
C, push-arg new-expr без tsc_arc_alloc), #406 (W-диагностика третьей лакуны).


## §70. #405 — `Array<Arc<T>>`: Arc-ветки массивной механики + `_refcount=1` restore после ctor-копии (2026-12-17)

Проблема: element-path массивов не знал про Arc-хэндлы. (1) ensure-механика
макросов не имела Arc-ветки → undefined `tsc_array_push_Node__`/
`tsc_array_free_Node__`; (2) new-expr в push-аргах эмитился by-value
`Node_new(...)` без `tsc_arc_alloc`; (3) чтение `kids[0].name` — dot-on-pointer
invalid C.

Механика:
- **Идент-форма — ключ к распознаванию.** @heap-массивы коллапсируют к голому
  имени класса (`Array_Node`, #361 `_arrayElemIdent`), Arc-массивы сохраняют
  pointer-форму идента: `cTypeToIdent('Node *')` = `Node__` → `Array_Node__`.
  Раундтрип назад: `_arrIdentToCType` (helpers) + Index-case инфера (infer.ts) —
  `Node__` → `Node *` через класс-реестр + `_userClassPre` (order-safe, #397).
- **`_isArcPtrType(ctx, t)`** (helpers): bare `X *` → pointee-имя, НО решает не
  форма указателя, а маркер `ctx._arcClasses.get(base)?.arc` — bare `X *`
  также именует nullable value-class поля #359 (tsc_malloc-блоки без
  refcount-заголовка; первая версия гейтилась только «value class не heap/
  pool» и переключила nullable-присваивания на tsc_arc_alloc — поймано
  регрессом 07 nullable-field-*, 4 c-compare). Плюс отсечки: @heap/arena
  (свои #361-ветки), pool (BSS-слоты), Weak-only (нет сильной ссылки).
- **Arc-ветки в ensure-механике**: `_ensureArrayStruct` (free+push макросы для
  `Node__`), `_ensureArrayFreeMacro` drop = `if (slot) { X_free(slot);
  tsc_arc_release(slot); }` (NULL-гард: release-макрос разыменовывает),
  `_ensureArraySetCheckedMacro` releaseOld тот же (#404-путь).
- **new-expr arc-ветка** (new-expr.ts): срабатывает при
  `_isArcPtrType(ctx, ctx._expectedType) === cname` — поэтому push-путь
  (method-dispatch) и append-идиома (array-index-assign) ставят
  `_expectedType = etC` ДО `argsToC`/`exprToC` (single-evaluation контракт).
  Эмиссия: `_tsc_arc_N = tsc_arc_alloc(...)` + ctor `X_new(argsC)` или
  `(X){...}` literal + `_refcount = 1`. E301 на static-аллокаторе, E415 при
  ctor-аргах у класса без конструктора.
- **Push-контракт**: fresh `new T(...)` — move rc=1 (без retain); заёмный
  Ident — NULL-safe обёртка `(x && tsc_arc_retain(x), x)` (короткое
  замыкание; гейт `_isArcPtrType(etC) && pushSym?.isArc` — НЕ `_pushArcElem`,
  тот только для New-аргов). set_checked/append: borrow-RHS retain, fresh нет.
- **КРАШ-ФИКС `_refcount = 1` restore**: `X_new` возвращает `{0}`-struct —
  `*blk = X_new(...)` затирает префикс, поставленный `tsc_arc_alloc` (p[0]=1).
  Три сайта копирования: vardecl (`let x: Arc<T> = new T(...)`), arc-helpers
  (`_tryArcFieldAssign` ctor-ветка), new-expr (push-темп). Без restore
  одиночный владелец умирал «по счастью» (rc 0 → release −1 → free, баланс
  live_arcs сходится), шаринг — UAF: retain от лжи, ранний release освобождает
  блок, второй владелец смотрит в freed. Зелёные до сих пор arc-тесты не
  ловили, потому что качали только rc=1→release. `_weakcount` восстанавливать
  не нужно — {0}-копия уже нулевая.
- **`_arcClasses` pre-scan**: TypeRef-ветка расширена с Weak-only до Arc+Weak —
  ловит `Arc<T>` в typeArgs аннотаций (`kids: Array<Arc<Node>>`) → класс-элемент
  получает refcount-префикс даже без явного `new Arc<T>()`. `_userClassPre`
  info дополнен isPool (pool-класс, объявленный позже, не примется за arc).

Тесты (+5, 08:291→296, всего по прогонам 2784, все 16 секций + book зелёные):
arc-elem-push-read [R] (push fresh/borrow + `->`-чтение + live_arcs/strings
зонды), arc-elem-index-assign [R] (set_checked replace + retain borrow),
arc-elem-field-array [R] (Box_free-каскад `Arc<Node>[]`-поля), arc-elem-oob-write
[F] (E405 panic-путь), err-arc-elem-push-static [E E301]. Переснапшоты
(легитимный сдвиг `_refcount = 1;`): 04 arc-new-ctor-args, field-arc-ctor,
field-arc-heap-class, field-arc-nullable-assign.

Лакуна (отдельный issue, НЕ #405): method call на receiver `arr[i]` / `obj.f[i]`
(`kids[0].describe()`) — class-method dispatch требует Ident-класс из
`classSym`; эмитит `kids.data[0].describe()` invalid C. Одинаково сломано для
@heap с #361 и для Arc (method-dispatch.ts ~1064, комментарий ~1107).

Спека: 08-arrays-ownership.md — раздел «Массивы Arc-хэндлов: `Array<Arc<T>>` /
`Arc<T>[]` (#405)» (идент-пара vs @heap, refcount-префикс класса, `_refcount=1`
инвариант, push/set/free контракты, -> чтение, лакуна методов).

Follow-up из §69: #407 (concat fresh-RHS течёт), #408 (push двойное
вычисление), #406 (W-диагностика третьей лакуны) + новый issue про
method-on-element receiver.

## §71. #407 — String binary `+`: fresh-операнды в темпы (2026-12-17)

Асимметрия: цепочка 3+ операндов (`_stringConcatChain`, operators.ts) издавна
темпировала ЧИСЛОВЫЕ и fresh-строковые операнды (`_isHeapStringInit`) с
post-stmt release, а бинарная ветка `+` (там же, ~460) — только числовые
(`tsc_i32_to_string` → `_tsc_cat_N`). Строковые fresh-операнды (результат
`toString()`, вызов heap-string функции, вложенный конкат) уходили инлайн в
`tsc_string_concat(...)` без release → утечка rc=1 на каждый операнд.

Фикс: в обеих else-ветках бинарного пути тот же гейт, что в цепочке:
`else if (ctx._isHeapStringInit(node.left/right))` → `String _tsc_cat_N =
<deref>; _pushPostStmtCleanup(release)`. Детектор `_isHeapStringInit`
(arrays.ts) уже покрывает: Binary+ на String, TemplateLit с expr, String()
/fromCharCode/JSON.stringify, `_heapStringFuncs` (функции, у которых `return`
в теле содержит heap-op — populated в func.ts по lines-скану), String-методы
(toLowerCase/trim/replace/…), toString на не-String. НЕ fresh: литералы
(immortal rodata, release no-op — темп бессмыслен), заёмы Ident/Member/Index,
тернарник (консервативный заём как #396 — release снял бы ссылку занятой
ветки; задокументировано в спеке).

Return-позиция: Return-обработчик (control-flow.ts) во всех путях
(`_ret_N` temp + flush post-stmt cleanups) корректно освобождает темпы ДО
`return` — тест concat-fresh-return фиксирует `_ret_1 = concat(...); release
(_tsc_cat_0); return _ret_1`.

Тесты (+2 [R], 04:236→238): concat-fresh-operand (stmt: fresh RHS/LHS/оба —
`mk()` из `_heapStringFuncs` + `n.toString()`; red давал after=3),
concat-fresh-return (return-позиция через wrapper-use; red давал after=1).
Переснапшоты (легитимный сдвиг на темпы): 06 overloads/by-type,
08 arrays/reduce-diff-type — оба были `return tsc_string_concat(acc,
tsc_i32_to_string(x))` инлайн. Лик-зонд: `tsc_debug_live_strings()`.

Спека: 03-strings.md — расширен раздел темпов: контракт fresh-строковых
операндов симметричен числовым и цепочке; смешанный тернарник = консервативный
заём. Статус: unverified · #205, #407.

## §72. #408 — push: однократное вычисление аргумента (2026-12-17)

`a.push(mk("a"))` компилировался в ДВА вызова mk: `argsToC` темпировал
fresh-строковый аргумент (`String _arg_0 = mk_string(...)` + post-stmt
release), а push-кейс ре-эммитил выражение инлайн в макрос —
`tsc_array_push_string(&a, mk_string(...))`. Побочный эффект ×2, лишняя
аллокация; балансы refcount сходились (re-emit'ный fresh результат владеет
элементом, темп освобождается), поэтому лик-зонд молчал.

Фикс (method-dispatch.ts): (1) `argsToC` получил `opts.moveResult` — в move-
режиме fresh-heap-string temp НЕ получает post-stmt release (элементом
владеет массив, освобождает `tsc_array_free_T`; обычные вызовы сохраняют
caller-release); (2) pre-hook `_pushSingleArg` (single non-spread push)
выставляет ET `resolveDecimalBase ?? etC` ДО argsToC (тот же хинт, что
применял ре-эмит — decimal/arc-New формы не дрейфуют) и передаёт
moveResult; (3) push-кейс реюзит `argsC` для любого single-арга (раньше —
только New, #361). ctx.argsToC-обёртка (codegen.ts) проксирует opts.

Побочные находки (отдельные issues): heap-заём `a.push(s)` с heap-строкой —
struct copy ДЕЛИТ refcount cell с s → `tsc_array_free_string` release
элемента + `tsc_string_release(s)` → двойной release (после free rc-ячейки
UB, live-счётчик может уйти в −1; corpus не ловит — литералы/нет зонда).
Multi-arg push `a.push(1, 2)` молча ДРОПАЕТ второй аргумент (эммитится один
push). П2: TS разрешает оба сценария.

Тесты (+1 [R], 08:296): push-single-eval — счётчик вызовов mk (red: 2, green:
1) + лик-зонд. Переснапшоты: append-at-length-string, warn-array-push (W017
форма сохранена). Спека: 08-arrays-ownership.md «Однократное вычисление
аргумента (#408)».

## §73. #406 — W018: heap-литерал в теле цикла при allocator:"static" (2026-12-17)

Диагностика-удобство (не баг): heap-backed литерал (array literal, `Array.of`,
`Object.keys`) в теле цикла на static-аллокаторе аллоцирует backing store из
ring pool на каждой итерации и освобождает в конце итерации. Семантика TS
корректна (утечки нет, каждая итерация видит свой store) — но churn растёт с
числом итераций, пул фрагментируется. Gotcha §52.

Фикс: `_warnHeapLiteralInLoop(node, what)` (codegen.ts, рядом с
`_warnTransientStringStore`) — gate `_allocatorName === 'static' && _loopDepth
> 0` → `warnCode('W018', ...)`. Единая точка — `heapArrayLitStore`
(misc/arrays.ts) получил optional `node` и вызывает warn; все 6 вызовов
передают node (Array.of/Object.keys — call-dispatch, vardecl ×3, expr
литерал). Два спец-пути мимо heapArrayLitStore (async top-level helper
`_arrlit_N()` и hoisted-lambda store в expr/dispatch.ts) предупреждают явно —
alloc в хелпере, но вызов (и аллокация) на позиции литерала; hoisted-lambda
генерируется в синтаксической позиции → `_loopDepth` корректен. False
negatives допустимы (W017-стиль): литерал вне цикла, вызываемый в цикле,
молчит. `new T[n]` — НЕ литерал, не покрыт.

W018 (diagnostics.ts): `heap literal in loop body: {what} allocates on every
iteration (allocator 'static')` — help: hoist литерал в const вне цикла.
Desktop heap — молчит (per-итерационный malloc/free — норма).

Тест: warn-array-lit-loop [F] (profile avr) — `let parts = ["a", "b"]` в
for-цикле; expected.c содержит `_tsc_arr_data_alloc` внутри цикла (gotcha
§52 дословно); RED = Missing warning[W018] (fix не меняет C-вывод —
expected.c генерился до фикса). GREEN: 16:63 (+1). Спека:
13-platform-capabilities.md — W018 дописан в строку `allocator: "static"`.

74. **#410 — метод на не-Ident ресивере (arr[i].m(), h.node.m(), h.kids[i].m())**.
method-dispatch (calls/method-dispatch.ts) резолвил класс ТОЛЬКО через
`classSym` (Ident) → Index/Member-ресиверы падали в blind dot fallback и
эмитили dot-on-pointer (`kids.data[0].describe()` — invalid C). Фикс: при
`!classSym` резолвим класс из C-типа ресивера — Index: `inferType(object)`
→ `Array_X...` → slice(6) → `_arrIdentToCType` (heap `Node` → `Node *`,
Arc `Node__` → `Node *`); Member: `inferType(baseObject)` напрямую. `X *`
→ `X_m(obj)`, value → `X_m(&obj)`. Move-методы: Index → E009, Member →
E007 (как Ident-guard). explicitMut/E013 — остался Ident-scoped (нужен
varKind биндинга).

**Sibling-баг (тоже #410): вывод return-типа вызова метода на
pointer-образном ресивере.** `_inferCall` member-ветка (types/infer.ts):
`classes.get(lookupType)` промахивался на `X *` (heap value / heap-поле /
Index-элемент) и `X__` (Arc) → int32_t → `console.log(n.describe())` на
@heap Ident и даже `new Node().describe()` эмитили `tsc_out_i32(String)`.
Фикс: strip `const |mutable ` + ` *`, затем `__` (зеркалит Member-fallback
inferType:247). Корпус этого не покрывал (print строковых методов на
pointer-ресиверах не было) — все секции зелёные.

Gotchas: (а) `Array_Node` = heap-элементы, `Array_Node__` = Arc-элементы
(НЕ-heap класс), `Array_Node____` = Arc над @heap — двойная непрямость,
ломкий непокрытый случай → #413 (не чинить в #410-скоупе). (б) Метод на
Arc-Ident (`let a: Arc<T>; a.m()`) всё ещё dot-fallback — classSym не null,
ctype `T__` мимо `classes.has` → #414. (в) Реген expected.c обязателен
после инференс-фикса: routing `tsc_out_i32`→`tsc_out_string` меняет C.

Тесты: elem-receiver-call [R] (heap-элемент `Node_describe(kids.data[0])`,
value `Pt_add(&ps.data[0], 5)`), arc-member-receiver-call [R]
(`ArcNode_describe(h.kids.data[0])`, `Node_describe(h.node)` — Node для
Arc-части НЕ @heap, как в каноне #405). Спека: 08-arrays-ownership.md
(лакуна → контракт #410), 07-classes-ownership.md:101 (формы вызова).

75. **#411 — push заёмной heap-строки делит refcount-ячейку (UAF)**.
Desktop String = `{data, length, capacity, uint32_t *_refcount}` — rc-ячейка
в heap, структурная копия делит УКАЗАТЕЛЬ на неё. `a.push(s)` (заём): макрос
`String _v_ = (s)` + `tsc_array_free_string` (rc 1→0 → free) + scope-release
`s` (декремент освобождённой ячейки — UAF, «молчит» из-за tcache). Фикс:
push-кейс method-dispatch — заёмный String-lvalue (Ident/Member/Index,
single-arg) оборачивается `tsc_string_clone(...)` (value-retain; контракт
тот же, что #298 closure-env retain и #405 Arc-retain). Fresh RHS НЕ
клонируется: moveResult-temp (#408) уже отдал единственную ссылку массиву —
retain дал бы leak. Литералы (rodata) не оборачиваются.

Gotchas: (а) #394 Ф2 heapify-копия уже делала retain-цикл «по контракту
push-макроса» — но сам push контракта не выполнял; теперь выполняет.
(б) UAF-«молчун»: red НЕ ловится runtime-зондом (after=0 и со сломанным
кодом — tcache перезаписывает ячейку до декремента) — контракт пинится
c-compare: expected.c с `tsc_string_clone` написан руками до фикса, RED =
C mismatch. (в) `tsc_string_retain` возвращает void — в expression-позиции
только `tsc_string_clone` (или comma-оператор как у #405).

Тест: string-elem-push-borrow [R] (08-collections/arrays) — push(s),
push(mk-темпа t), чтение s после push, live_strings before/after=0. Спека:
08-arrays-ownership.md, параграф за #408 («Заёмная heap-строка
клонируется»).

76. **#412 — multi-arg push хранит каждый аргумент**. Push-макрос —
стейтмент (`do {} while(0)`, без значения) → N>1 аргументов НЕ комма-цепочка,
а цепочка стейтментов: пуши 1..N−1 в `lines`, последний — возвращаемое
выражение. Push-кейс method-dispatch переструктурирован в per-item конвейер:
eval-цикл (single-arg реюзит общий argsC как до фикса; multi — по одному
`argsToC([arg], ..., {moveResult:true})` на аргумент; общий pre-eval для
multi СКИПАЕТСЯ через `argsToC([])` — иначе мёртвые темпы + двойные побочные
эффекты) → W017-цикл → ensure-макросов/cleanup once → wrap-цикл
(packer/opt/move-mark/deref/retains/#411-clone — всё per-item). Порядок
обеспечений/очисток сохранён относительно старого кода (single-arg выход
байт-в-байт идентичен): move-mark теперь В wrap-цикле ПОСЛЕ cleanup-reg —
ок, т.к. postStmtCleanup и registerSymCleanup разные очереди; closure-macro
ensure поднят выше — ок, et-типы closure/unknown/opt взаимоисключающие,
ensure-порядок между ними невозможен.

Gotchas: (а) порядок вычисления: аргумент вычисляется перед СВОИМ пушем —
`a.push(1, a.length)` видит предыдущие пуши (JS вычисляет все items первыми);
заморозка в темпы отвергнута ради читаемого C, расхождение задокументировано
в спеке. (б) zero-arg `a.push()` теперь no-op `(${objC}).length` — раньше
ложился фантомный элемент `0` (length+1). (в) spread-push `a.push(x, ...b)`
по-прежнему теряет spread — filed #415, спека фиксирует ограничение.
(г) `a.push(p, p)` класс-элементов → E002 на втором аргументе (move-mark
per-item, порядок: eval → mark). (д) мёртвый `_pushArcElem` (write-only
остаток #405) удалён при реструктуризации.

Тесты: push-multi-args [R] (числа + zero-arg), push-multi-args-string [R]
(clone на заёме + moveResult-темп + литерал + live_strings), 
push-multi-args-class [R] (move + зануление обоих источников),
err-push-multi-args-same-moved [E] (E002). Спека: 08-arrays-ownership.md,
параграф «Multi-arg push хранит каждый аргумент (#412)» + правки
устаревших «старый путь» в #408/#411 параграфах.

## 77. #413 — Arc/Weak над @heap/@pool-классом: E106 вместо тихого Node * *

Проблема: `resolveType` ветка Arc/Weak безусловно дописывала `*` к внутреннему
типу. Для @heap-класса внутренний тип уже `Node *` → `Arc<@heap Node>` =
`Node * *`, массив → `Array_Node____` с полем `Node * * *data` (тройная
звезда), dot-вызов `kids.data[0].describe()` по `Node **`, `tsc_out_i32` для
string-метода — молчаливый генератор невалидного C. При этом класс-эмиттер
уже навешивал ARC-поля (`_refcount`/`_weakcount` в struct), а аллокация
оставалась `tsc_malloc` — половинчатое состояние.

Решение — вариант (б) из issue, НЕ (а): в ветку Arc/Weak добавлен E106-gate
(resolve.ts, после COPY_ONLY-проверки): если inner-класс @heap/@pool (по
`ctx.classes` reg или `_userClassPre` pre-scan, порядок-безопасно #397) →
`TypeError: Arc<T> cannot wrap the @heap class "Node" — ...`.

Почему НЕ «просто убрать звезду» (а): C-тип `Node *` для @heap-класса — его
обычное значение; Arc-ность невосстановима из C-типа. Оба ключевых гейта
существуют намеренно: `_isArcPtrType` исключает `isHeap` (helpers.ts:239 —
«@heap elements are owned allocations»), `_arrayElemIdent` схлопывает
`Node *` → голый `Node` → `Array_Node` (owning-free). Убрать звезду = Arc
молча даунгрейдится до move-семантики (нарушение П6). Полноценная поддержка
= «arc-class дизайн»: класс, упомянутый в любом `Arc<...>`, глобально
переключается на `_tsc_arc_alloc` + release-cleanups (аллокация в newToC,
free-макросы, move/retain для plain-слотов, `_arrayElemIdent`) — изменение
языка, оформлено отдельным enhancement-issue.

Gotchas: (а) `Ref<@heap T>`/`Mut<@heap T>` строят ту же двойную звезду
(`const Node * *`) — НЕ покрыто E106-gate (другая ветка resolveType), отдель-
ных тестов нет; упомянуто в комментарии issue. (б) `_arcClasses` pre-scan НЕ
исключает heap-классы (struct получал ARC-поля) — исключение только в
`_isArcPtrType`; теперь комбинация вообще не доходит до эмиттера. (в) corpus
не содержал ни одного `Arc<@heap` — регрессии нулевые.

Тесты: err-arc-heap-class [E] (репро из issue), err-weak-pool-class [E]
(Weak над @pool(4)). Спека: 04-arc-weak.md, Ограничения — новый пункт
E106 + «почему» + указание на plain-класс путь (#405).

## 78. #414 — метод на Arc-Ident-ресивере + retain аннотированной Arc-копии

Проблема 1 (issue): `let a: Arc<T> = new T(); a.m()` → blind dot-fallback
`a.m()` (invalid C). Причины: value-ветка method-dispatch ждёт
`classes.has(classSym.ctype)` — для Arc-биндинга ctype `T *` (мимо); #410-ветка
ждёт `!classSym` — Ident её не проходит. Маршрутизация типа результата уже
работала (#410 infer.ts) → `tsc_out_string(a.m())`: валидный wrapper вокруг
невалидного вызова.

Фикс 1: новый Arc-Ident-бранш в method-dispatch (после pool-ветки, до
value-ветки): `_isArcPtrType(ctx, classSym?.ctype)` → resolve `X`, emit
`X_m(a)` (ручка = `X *`, self — `const X *`, без `&`). Контракты в ветке:
move-метод → E016 borrow_type 'Arc<T>' (симметрично `_markMoveMethodReceiver`,
который уже кидал E016 для sym.isArc); isExplicitMut + const → E013; async →
E415. Weak-only классы не попадают (Weak не arc-marked, доступ через
upgrade). Пользовательский clone() — обычный methodInfo (заём self); derived
.clone() проваливается в #387 p2 ветку ниже.

Проблема 2 (найдена тестом, П6): аннотированная копия `let b: Arc<Node> = a`
шла МИМО retain-ветки vardecl (гейт `!typeAnn`) → голый `Node *b = a;` без
retain, без isArc-флага, без cleanup — нарушение контракта спеки (таблица
retain в 04-arc-weak.md; #391 «инферред наравне с аннотированными»).
Инферред-форма работала, аннотированная — нет; покрытие корпуса нулевое.

Фикс 2: гейт расширен до `!typeAnn || (typeAnn.TypeRef && name === 'Arc')`;
источник типа — initSym.derefType (как раньше), non-Arc аннотации идут мимо.

Gotchas: (а) tsc эмитит dist даже при type-error (нет noEmitOnError) —
«pnpm build >/dev/null 2>&1 && ...» маскирует провал сборки: зонд показывал
fresh output при упавшем build. Проверять build явно (tail вывода), не
только exit chain. (б) TS18047: TS не сужает classSym через
`_isArcPtrType(ctx, classSym?.ctype)` — в новой ветке `classSym?.varKind`.
(в) Дот-фаllback для неизвестных методов на plain Ident-классах —
предсуществующая дыра (не #414): methodInfo undefined → invalid C молча.

Тесты: arc-ident-receiver-call [R] (описание+арг-метод, retain-копия,
live=1, двойной вызов после копии), err-arc-move-method [E] (E016
Arc<T>). Спека: 07-classes-ownership.md (предложение #410 расширено),
04-arc-weak.md (таблица retain: обе формы записи).

---

## 79. Декабрьский кластер массивов: #426 / #421 / #415 / #422 (2026-12-18)

Четыре ишью одной сессией (e41aacfb → 659c1ee0 → 3a877c3f → a8ed1f74), все закрыты. Итоговый прогон (40): 2825/0/8.

### #426 — bare install/update: silent skip registry-unknown fresh dep (e41aacfb)

Регрессия #417: isRegistryManaged-гейт в syncFromManifest и bare-update цикл молча
пропускали manifest-зависимость без lock-записи, чьё имя отсутствует в MOCK_REGISTRY
(exit 0, полуустановленный lock) — тот же класс silent-drop, который именованные ветки
#417 уже отвергают. Обе bare-ветки теперь exit 1 с общим сообщением
'package X not found in the registry'. УРОК П6 «no silent siblings»: чиня одну ветку
switch'а, прогонять grep по ЕЁ сёстрам — они почти наверняка тянут тот же дефект.

### #421 — sort/reverse/fill в expression-позиции (659c1ee0)

`arr.sort().length` / `const r = arr.reverse()` давали invalid C: макросы в runtime.h
были statement-обёртки `do{...}while(0)`, а infer.ts дефолтил их результат в i32.
Фикс: GNU statement expressions `({ ...; *_a_; })` возвращают receiver — по образцу
попередних pop/slice/concat/includes. КЛЮЧЕВОЙ ГОТЧ: static inline функцию в runtime.h
написать НЕЛЬЗЯ — `Array_i32`/`Array_f64` typedef'ы живут в генерируемой программе
ПОСЛЕ include; statement-expr раскрывается лениво на call-site, где типы видны. Это
канонический паттерн для ЛЮБОГО нового макроса-мутатора в runtime.h. infer.ts возвращает
objType для mutator'ов по документированному Self-контракту (08-arrays.md).

### #415 — push spread unroll (3a877c3f)

`a.push(0, ...b, 6)` молча ронял всё после первого аргумента, а lone `a.push(...b)`
пушил весь Array-struct одним элементом. Push-кейс эмитит позиционные элементы
(per-item контракт #412) и каждый spread-сегмент в порядке аргументов как runtime
copy-loop `for(size_t _spi_N=0; ...src.length; ...)` с per-element ownership
(tsc_string_clone / _classRetainCalls / arc-env retains). Динамический источник
(call/field/index) замораживается один раз в `Array_T _spread_N` (JS
single-evaluation); Ident-хэндл используется напрямую. Несовпадение типа элемента —
error[E425] вместо slot-aliasing UB. Возврат — последний позиционный push или length
при хвостовом spread (JS push return value).

### #422 — рост-мутаторы на не-владеющих данных → E426 (a8ed1f74)

Push/unshift/splice(+insert)/resize/reallocate и идиома `a[a.length]=v` зовут
`_tsc_arr_data_realloc` на data-указателе приёмника. Три вида приёмников не владеют
хранилищем: `@static` (фиксированный BSS-буфер), range-view `a[b..c]`
(data = src.data + start, capacity 0), слот `await Promise.all(...)` (поле state
machine, capacity 0) — рост молча realloc'ил static/чужую память (UB/abort). Теперь
error[E426] до эмиссии, по образцу E301/E010.

**ГЛАВНЫЙ ГОТЧ СЕССИИ: `.slice()` — это owned deep copy, НЕ view.** Первый вариант
guard'а запрещал `a.slice(1).push(9)` по строке спеки, lump'авшей slice с view —
а runtime `tsc_array_slice_*` делает `_tsc_arr_data_alloc` + memcpy, capacity = n
(для строк — retain каждого элемента). Ложный запрет валидного TS — П6 в обратную
сторону. Исправлена сама спека (08-arrays-ownership: view = ТОЛЬКО RangeIndex),
добавлен [R] slice-push-owned как регресс-защита. Урок: семантику ownership брать из
runtime-кода, не из пересказа в доке.

Провенанс в guard'е (misc/array-growth-guard.ts, `_rejectBorrowedGrowth`):
- `sym._isStaticArray` — существующий флаг @static;
- `sym.initNode` — vardecl-define теперь сохраняет Call/RangeIndex-инициализаторы
  массивов (ОБЕ define-ветки, typeAnn и inferred); consumer'ы kind-guard'ят 'ArrayLit',
  проверено;
- `_borrowedData` — новый флаг на chain-темпах Promise.all-линков и на define слота
  Promise.all в async-stmt.ts;
- голый RangeIndex-приёмник (`a[1..].push(9)`) проверяется напрямую по AST-узлу.

Модуль helper'а вынесен в misc/ ОТДЕЛЬНО от method-dispatch: граф импортов
method-dispatch → vardecl → assign → array-index-assign — helper внутри любого из них
создаёт цикл. E426 регистрирует точный контекст: имя+prop+причина (BSS/range/Promise.all).
Нерастущие операции (чтение, .slice(), .concat(), запись по существующему индексу)
легальны. append-идиома `a[a.length]=v` routes через array-index-assign в push-макрос —
закрыта тем же helper'ом (П6: no silent siblings).

Тесты: +19 кейсов сессии (см. §8 прогон (40)); err-* все сначала красные по правильной
причине, [R] slice-push-owned регресс-гвард. Спека: 08-arrays.md (блок запрета роста),
08-arrays-ownership.md (исправление view-классификации + блок #422),
13-build.md (@static no-growth контракт).

## 80. #429 — матрицы покрытия владения: инвентарь инвариантов + аудит (2026-12-18)

Реакция на декабрьский кластер: coverage внутри эпиков пинит клетки, о которых
автор знал; дыры живут на пересечении осей. Матрицы (error-matrix, drop-matrix)
были **инвентарём сделанного, а не обязательством** — #398 добавил Promise.all-слоты,
и ничто не заставило спросить «а слот удовлетворяет инвариантам роста?». Диагноз
сессии: гарантии существуют только две — красный тест и машиночитаемый артефакт,
чьё неиспользование само красное. Прецеденты: value matrix (#223) + checkManifest
(#312 H10). Issue #429 stage A+B (report-mode; hard-fail — отдельный stage C).

Артефакты (все новые):
- **`packages/spec/spec/04-ownership/04-invariants.md`** (stage A): перекрёстный
  реестр инвариант × диагностика × матрица × статус. Пустая ячейка = видимое
  несоответствие. Подключён в INDEX.md (04 → «Инвентарь инвариантов»).
- **`packages/tests/test/matrices/ownership.ts`**: типизированные оси `as const`
  (death: 3 src × 6 forms + 4 bad-forms; array-store: 11 recv × 4 op − 1 N/A;
  error-exit: 2 ctx × 14 exit; spawn-join 8; cascade 3; error-path 1) = **105
  клеток**, ID формата `domain:axis=val;...`, отсортированы. `expectedKindOf(cell)`
  задаёт контракт клетки: 'error' → кейс обязан иметь expected.error, иначе 'ok'.
- **`packages/tests/test/matrices/coverage-map.ts`**: центральная карта кейс→клетки
  (62 кейса, все пути проверены чтением input.tsc). Правило: новый кейс домена =
  строка карты в том же коммите; переименование кейса = красный guard.
- **`packages/tests/test/matrix-audit.ts`**: `pnpm exec tsx packages/tests/test/matrix-audit.ts
  [домен-фильтры]` — debt = отчёт (exit 0), **rot карты = exit 1** (путь исчез,
  клетка не определена, kind кейса противоречит контракту клетки). Kind-вывод
  зеркалит classifyTest раннера (expected.error → 'error').
- **Guard-сьют `packages/tests/test/spec/04-ownership/ownership-matrices.test.ts`**
  (10 тестов, движковый, `pnpm test:engine`): сортировка/дубликаты клеток,
  N/A-клетки реально в произведении, размеры произведений (death 22, error-exit
  28), kind-классификация каждой клетки, честность карты (пути существуют, клетки
  определены, kind совпадает). Это механизм непохоронимости: карту нельзя сломать
  молча.

Прогон аудита: **105 определено / 62 покрыто / 43 долг / 0 rot.** Долг = ценник
stage D (в #429 комментарием): death 2 (arena move, drop не-владельца),
array-store 31 (const-рост ×4 — **ждёт П2-решения**: TS разрешает `const arr.push`,
наш контракт не запинен; global ×4; fixed-n ×4; param/field ×3+3; fresh-result 3;
slice-copy 3; write-existing на не-владельцах ×4), error-exit 10 (async-плечо
#354-матрицы не писано: 9 async + sync return-value). Stage E-кандидаты (не
оматричены): move-T, borrow rules 1–5, Arc/Weak, clone-гейт, E415-семейство.

**Stage D-1 (#430, тот же день): долг 43 → 37.** const-рост оказался уже
легален компилятором (пробники 4/4 OK) — П2-решения не понадобилось: `const`
фиксирует привязку, не хранилище (interior mutability, как в TS), move из const
остаётся E003 — зафиксировано в 04-const-vs-let.md и строке инвентаря. Оплачено:
const ×4 (push через уже существовавший move-const-dst-push + новые
const-append-at-length/const-unshift/const-index-assign), arena-move (strings=1 —
перенос, не копия), err-drop-non-owner-type (стек-класс, E416; int/string/Arc —
тот же код). Аудит: 68 covered / 37 debt / 0 rot; guard 16/16; 08-collections 321
(+3), 14-stdlib/04-ownership зелёные. Дешевизну доказал: 6 клеток за одну сессию
без единого фикса компилятора. Долг-37: array-store 27 (write-existing на
не-владельцах, field/param/global/fixed-n/fresh-result/slice-copy) + error-exit
10 (async-плечо — mx-шаблоны есть).

**Stage D-2 (#431, тот же день): долг 37 → 33, и матрицы окупились по-настоящему —
6 живых багов.** Оплачено зелёным: async break/continue/rethrow-ident/rethrow-wrap
(4 новых mx-кейса) + sync return-value (ремап: два старых catch-return кейса
оказались VALUE-выходами). **Ложь карты**: mx-sync-catch-return был вписан как
`return e` по ярлыку NOTES.md («return e ... after=0»), а фактически делал
`return true` — семантическая ложь, которую аудит не видит (он проверяет kind и
существование, не семантику). Урок в 04-invariants.md: маппинг обязан опираться
на прочитанный input.tsc. Ремап вскрыл реальную дыру: **`return e` из catch-арма
не покрыт никем** — и при первой же проверке оказался красным. Итог прогона
10 клеток: 4 зелёных + 6 багов по 4 корням (ишью #432–#435, все с красными репро
в теле): (A) **value-плечо Result без владельца** — sync+async return-e утечка
after=3 и discard happy-value: Result_free освобождает только error-плечо;
(B) finally-локал в async hoisted в state-поле без release-on-overwrite — утечка
каждую итерацию; (C) union-catch bind `e` не объявлен в poll — invalid C;
(D) `const t = e` в async arm — декларация не эмитится через resumption —
invalid C. Красные кейсы НЕ в корпусе (конвенции known-red нет): их место —
тела баг-ишью (шаг 1 TDD), клетки остаются видимым долгом аудита до фикса.
Аудит: 105/72/33/0; 09-errors 160 (+4). Готч: native-строка внутри async-fn
должна содержать `;` ВНУТРИ кавычек (`...());"`), иначе poll-эмит теряет её.

**Stage D-3 (#439): долг 33 → 12 — и третья волна багов: запись по индексу на
не-владельцах.** Три [STABLE]-блока: D-3a (006cca73) — 4 [E]-кейса роста на
не-владельцах (static/range/promise-all unshift + promise-all append-идиома,
все E426 от #422) + fixed-n write_existing [R]; D-3b (6a82cd77) — 12 [R] роста
на владельцах (global/param/field × push/append-идиома/unshift, fresh-result
Object.keys ×3, slice ×2 — все runtime-green с первого прогона, realloc-цепочка
растит владельцев как локалов); D-3c — 4 [R] write_existing
(global/param/field/slice). Итог: 21 клетка оплачена, 3 красные → **#440–#442**
— слепая зона ровно там, куда указывал долг: рост закрыт E426 (#422), а запись
`a[i]=v` на не-владельцах не тестировалась никогда. Три разных корня: #440 —
@static-массив эмитится анонимным struct'ом, checked-write макрос
(`Array_i32 *_a_ = (arr)`) не компилируется (чтения через поля работают,
записи нет); #441 — запись в promise-all слот эмитит голый `r` вместо
`self->r` (чтение и poll-free правильные, сломан только IndexAssign в
скоуп-фри контексте); #442 — checked-write требует `idx < capacity`, у заёмов
capacity=0 → паника E405 на любой записи; направление фикса — length-bounded
вариант макроса по флагам провенанса #422 (RangeIndex/Promise.all в initNode).
Спека в обе стороны обещает запись (08-arrays-ownership: «нерастущие операции
легальны»; 13-build: «заполнение — индексами или fill-forward»). Аудит:
**105/93/12/0 — весь остаток = охарактеризованные красные с открытыми ишью**
(#432–#435 error-exit ×6, #438 fixed-n рост ×3, #440–#442 запись ×3),
неохарактеризованного долга ноль. Сьюты с D-3c: 04-ownership 244, 10-async
238+1 skip, 08-collections 336, 14-stdlib 402+3 skip. Порядок фиксов: #438
(расширить E426 kind-гейт на fixed-N, дёшево) → пара #441+#442 → #440 →
error-exit #432–#435.

**#438 закрыт:** `isFixedArray`-флаг из vardecl/dispatch теперь проверяется в
`_rejectBorrowedGrowth` (все методные формы роста) и в `_tryArrayIndexAssign`
до return'а (идиома `a[a.length]=v`); 3 [E]-кейса
(`err-fixed-n-{push,append-idiom,unshift}`), аудит **105/96/9**. Зонд при
написании вскрыл шире: ВСЯ поверхность методов `T[N]` за пределами индексных
чтение/запись + `.length` излучает invalid C (pop/fill/sort/reverse/slice/
indexOf/join → header-макросы на голом C-массиве; `T[N]`→`Mut` конверсия —
incompatible pointer; параметр `i32[3]` распадается в скаляр, тело эмитит
мусор в обход E426) → **#443**, спека-строки попинены честно (легальность
«нерастущих» на не-владельцах теперь явно не распространяется на fixed-N).
Готч зондов: прямой gcc из Git Bash молча no-op (cc1 не стартует без MSYS2
окружения — «exit 0», объектник не создаётся); проверять только через
`msys2Bash()`-обёртку (`bash --login -c 'export PATH=/mingw64/bin:$PATH && gcc …'`),
см. заголовок `packages/test-engine/src/compilers/msys2.ts`.

**#441+#442 закрыты (пара):** запись `a[i]=v` на заём-приёмниках (range-view /
Promise.all-слот, `capacity=0`) эмитится через новый вариант
`tsc_array_set_len_checked_<T>` (общая приватная `_emitArraySetMacro(...,
lengthBounded)` в helpers.ts; граница — `length`, append-ветки нет — рост
уже E426), а не через capacity-bounded дефолт, который паниковал на каждом
индексе (`idx >= capacity` при 0). Предикат заёма вынесен в
`_isBorrowedArray(sym)` (array-growth-guard.ts): `_borrowedData`-флаг (слоты
Promise.all ставят его, initNode у них нет) ∨ initNode `RangeIndex` ∨ init
`Promise.all(...)`. #441-плечо: приёмник-Ident в poll-теле квалифицируется
`self->r` (тот же идиом, что чтения: `ctx._selfCtx?.promoted.has(name)`);
бонус-фикс — `_registerElemWriteCleanup` скипает promoted (их фритит `_cleanup`
из `arrayFields`; регистрация эмитила голый `&r` в driver + double-free) и
заёмы (source владеет payload — регистрация делала бы повторный release
String/класс-элементов). Готч compound literal: `exprToC(RangeIndex)` возвращает
брейсед-инициализатор `{...}` (валиден только в декларациях) — в expression-позиции
(`a[1..][0]=9`, приёмник макроса) нужен типизированный `(Array_T){...}`; и
компы внутри brace РЕЖУТ аргументы макроса препроцессором — аргумент экранируется
скобками `(&((Array_T){...}))`. Заодно аудит вскрыл до того мёртвый ключ в
coverage-map (`op=write_existing` с подчёркиванием в slice-write-owned — строка
не совпадала с каноничным `write-existing` и молча не считалась; guard-тест
ловит такое только в ROT-списке stage-B). Аудит **105/98/7**, долг = static-bss
write (#440) + 6 error-exit (#432-#435).

**#440 закрыт:** домен array-store **долг 0** (аудит **105/99/6** — остались
только error-exit). @static-массивы эмитятся как настоящий `static Array_T`
(через `_ensureArrayStruct` — typedef уезжает в typedefs-секцию, она всегда
выше topLevel в сборке, порядок безопасен), а не анонимный layout-совпадающий
struct: первый statement checked-макроса `Array_T *_a_ = (arr);` — анонимный
тип это ДРУГОЙ pointer type, gcc отвергал. Спека 13-build.md при этом всегда
показывала типизированную форму — фикс приводит реализацию к обещанному.
Проверка заёма на статике НЕ нужна: capacity реальный (fill-forward
`length++` в пределах capacity — санкционирован), free не регистрируется
(BSS не освобождается). Два старых [F]-кейса allocator-static
(static-array-c-output/bss) перегенерены под новую форму (+`Array_Sprite`
typedef в expected.c). Готч: перегенерация expected.c через CLI —
`node packages/cli/dist/index.js build <input> --allocator static --out-dir …`
(мета-флаги из meta.json дублирует раннер), dist должен быть свежим
(CLI ходит в dist, зонды — в исходник через tsx).

**#444 закрыт** (sync-only, вскрыт при characteristic #432): Result-путь
try/catch (`_emitTryCatchResult`) эмитил только вырожденное try-тело из
одного throws-вызова: (1) стейтменты ДО вызова молча дропались во всех
позах/вариантах (вкл. try+finally); (2) void-поза дропала rest после вызова;
(3) rest жил без cleanup-фрейма → release owned-биндингов rest падал в конец
объемлющего блока, имя уже вне C-скоупа → invalid C. Async чист (hoisting
эмитит тело целиком: before в case 0, after после ok-чека). Корпус был слеп:
все try-тела в кейсах одно-стейтментные. Фикс: before — `ctx.visitStmt` до
декларации Result (биндинги регистрируются в объемлющий фрейм — как goto-путь
try: release на выходе объемлющего скоупа, ровно один на каждом пути); rest —
синтетический Block через `ctx.visitBlock(depth+1)` = полный фрейм-дисциплин
бесплатно; void-поза с rest — полная `if (ok) { rest } else { catch }`, пустой
rest сохраняет короткую форму → эмиссия одно-стейтментных кейсов не изменилась,
re-golding ~100 кейсов не потребовался. Два громких E415 upfront в
control-flow.ts (`_findThrowsFuncCall` → предикат `_isThrowsCallStmt`): второй
top-level throws-вызов (в throws-фн `_throwsCtx` даёт auto-пропагацию —
молчаливый ОБХОД catch, хуже дропа) и top-level `throw` (catch биндит payload
из Result, которого в этой точке нет) — оба до sequential Result chaining.
Готчи: `_syncTryInfo` ставится только в pool-goto варианте — Result-путь его
не ставит (throw-in-try-body раньше молча сбегал/давал вводящий E415);
bare `try {}` — невалидный TS, парсер пропускает (не чинилось); regen.ts не
берёт кейсы без expected.c — новый голд бутстрапится compileTsc + metaToOpts.
Кейсы: mx-sync-try-body-{sequence,rest-owned,void-rest-owned} ([R],
gcc-green: порядок before/after/caught, release rest-биндинга ВНУТРИ ok-арма),
mx-sync-try-{two-calls,throw-stmt} ([E] E415); rest-owned пинует только
rest-регион — его s-биндинг (value-слот pose) получил релиз в коммите #432.

**#432 закрыт** (value-плечо Result не имело владельца; 3 красных репро, все
after=3 → 0): корень — `Result_T_E_free` освобождает только error-плечо, у
value-плеча единственный владелец = назначение извлечения, но (a) sync
VarDecl-поза `const s = try { f() } catch {...}` не регистрировала release
биндинга; (b) async hoisted-слоты классифицировались по `_getStringFields` —
throws-класс владеет только `_base.message`, список пуст → слот не доходил до
`_cleanup`; (c) promoted-extraction `self->x = _result.value` перезаписывал
владельца без release-old; (d) голый `await f()` в try после divert-строки
дропал value-плечо. Характерная семантика кейса: `return e` из catch в фн, чей
return-тип — сам класс ошибки → `.ok=true, .value=e` (happy-path!), value доезжает
до биндинга позы ВЫЗЫВАЮЩЕГО. Фикс 4 точки: (A) match.ts обе позы — arm-клинап-фрейм
`{list:[rel], set, scopeIdx}` под rest-блоком (rest-биндинги умирают первыми,
биндинг позы последним — обратный C-порядку деклараций; ранние выходы смывают
через `_emitFuncCleanup` — flush после выхода пуст, ровно один release на пути;
гварды `_stmtTerminates` как у Arc) + owned-биндинг позы теряет C-`const`
(release мутирует слот — то же правило, что у обычного VarDecl); (B)
async-emit.ts + generator.ts — классификация по `_ensureClassFree` +
`_classFreeFn`, не по String-полям; (C) async-stmt.ts extraction —
`_selfSlotReleaseOld` по классификации слота перед присваиванием (zero-filled
раунд — no-op, все release-функции нуль-безопасны); (D) async-stmt.ts statement-
await — `if (ok) { rel }` после divert (зеркало sync-discard). Готчи: async-слот
живёт до `_cleanup` фн — счётчик живых строк ДО завершения видит законного
владельца (after=1 ≠ утечка): острый голд «ноль утечек» — через await-обёртку
churn (её `_cleanup` отрабатывает до возобновления вызывающего) — mx-async-
catch-return-error так и построен; catch-параметр в async — C-локаль poll-кейса,
НЕ hoisted-слот (UAF-опасение по фикс B в relay не подтвердилось); regen: 2 голда
усилились (mx-sync-try-body-rest-owned + throw-plain-error-union — новая строка
`tsc_string_release(s)` в arm-end). Кейсы: mx-{sync,async}-catch-return-error,
mx-async-value-slot-dropped ([R], gcc-green after=0×3); coverage-map +3 клетки.
Follow-up #445: Promise.all group-extraction кладёт значения в C-локали
кейса без релиза (репро after=6) + непродвинутая локальная extraction-ветка
(async-stmt.ts:706-707) — тот же корень, отдельный дизайн (локали через
resumption-границы, пересекается с #435).

**#433 закрыт (release-on-overwrite у всех райтеров promoted-слота).** Корень:
`_cleanup`-релиз один на слот, а слот перезаписывается каждый раунд цикла
(finally-локал `const marker = "fin"+"!"` → after=3). Фиксы (все в
async-stmt.ts `_emitAsyncRegStmt` VarDecl-ветка + sync-call-extraction):
(1) generic VarDecl-init — `_selfSlotReleaseOld` (хелпер #432) перед
`self->x = initC`; (2) sync-throws-extraction value-плеча — тот же хелпер
перед `self->x = _res_N.value`; (3) Arc-ветка — NULL-guarded innerFree +
`tsc_arc_release` перед `tsc_arc_alloc` (`tsc_arc_release` НЕ NULL-safe —
гвард обязателен, zero-filled первый раунд); (4) @heap-ветка —
`ctx._heapDeathDrop(cls, 'self->x')` под NULL-guard перед присваиванием temp
(каноническая форма `_cleanup`). Red-журнал: finally after=3→0, sync-throws
after=2→0, Arc/heap arcs=2 heap=2→0 (через временный RED-CHECK-коммент —
точечное отключение фикса, не stash). Кейсы: mx-async-finally-with-catch
(матрица, клетка async finally-with-catch — долг 105/103/2), async-ownership/
{loop-arc-heap-overwrite, sync-throws-loop-overwrite}. ГОТЧА: after=1 на
печати до `_cleanup` — легальный владелец последнего раунда (как #432):
острый голд через await-обёртку churn. Реген 11 голдов (4 async-ownership +
7 в 10-async: async-arrays×3, spawn-capture×3, state-machine — новое
усиление «release перед init» на promoted String/класс/массив/Arc/heap).
Спека: 10-async-ownership §7.2 «Re-init слота» + §7.9 (Arc/heap drop),  
09-cleanup.md буллет #433. Порядок в раунде: release старого → assign →
retain (Ident/Member/Index init).

**#434 закрыт (async union-catch bind).** Корень: `catch (e: A | B)` —
`resolveType(TypeUnion)` даёт `'void *'` → клауза проваливалась в wildcard-ветку
диспетчера, `emitArm` пропускал бинд → тело писало `e.message` без декларации
(invalid C; sync-зеркало работало). Фикс (async-stmt.ts, try/catch-эмиссия):
(1) нормализация клауз детектит `typeAnn.kind === 'TypeUnion'` → `unionMembers`
(dedupe, `Error→TscError`), каждый член обязан входить в слот try — иначе E415;
(2) диспетчер union-слота: guard — дизъюнкция тегов (`tag == _Err_A || tag == _Err_B`),
члены регистрируются в `matchedCls`; (3) `emitArm`: бинд `TscError e = tag ? _0._base : _1._base`
(тернарник по слайсам `._base`, последний arm — default; СДВИГ sync-паттерна из
match.ts isUnionCatch), `e` — borrow, `Result_free` arm-а владеет. Готча: бинд
не эмитится если param не используется (sync-чётность). Кейсы:
mx-async-multi-throw-loop ([R], клетка async union-catch → аудит 105/104/1),
mx-async-union-catch-mismatch ([E], E415 на член вне слота). ГОТЧА проектирования:
`catch (e: Error)` на union-слоте в async — по-прежнему E415 (нет базового арма,
осознанное расхождение с sync #356 p2, задокументировано в §7.7 E415-контрактах) —
если понадобится, это отдельная фича (wildcard+бинд базы), не баг. Дрейфа голдов
нет (10-async 241 без изменений). Спека: 10-async-ownership §7.7 «Union-catch
клауза» + E415-контракты, 09-errors.md буллет union-catch (кросс-ссылка).

**#435 закрыт (catch-param alias = формализованный borrow).** Корень длиннее,
чем в issue: декларация `AppError t = e;` в arm-е эмитилась корректно (попутно
починено #444), invalid C давал СТРАЙ-ФРИ — scan.ts мистайпит `t` (Ident-init
от catch-параметра не в preScanTypes → inferType → `int32_t`) → не промоутится →
async-stmt фолбэк `ctx.visitStmt` → vardecl регистрирует `AppError_free(&t)` →
top-level cleanup-стек (async-тела не пушат frames) → драйвер флашит в
`int main(void)`. Три ноги фикса: (1) флаг `_catchBorrow` на SymbolInfo — ставят
все define catch-параметров (async emitArm ×2, sync match.ts ×3), vardecl при
`const t = e` от borrow-символа не регистрирует cleanup и пропагейтит флаг
(цепочки `const u = t`); (2) алиас регистрируется в `catchParams` живого слота
(innermost-first) — `throw t` пропускает слот-фри как `throw e`, без этого
`self->_result = {.error = t}` + `Result_free` слота = преждевременный release
(мусор в message — поймано рантайм-зондом, НЕ компиляцией!); (3) sync
fall-through-поза (`const t = e; log(t.message)`) — тот же double-release был
замаскированным UAF (freed counter читался как 0), выживал по везению
аллокатора — теперь единственный release это слот-фри. ГОТЧА окружения: gcc в
этом шелле молча падает exit-1 (DLL-shadowing в PATH) — лечится префиксом
`PATH=/c/msys64/mingw64/bin:$PATH`; syncfall.mjs-зонд печатает в stdout, а не
пишет файл — редайректить. ГОТЧА теста: голд бутстрапить ПОСЛЕ полного фикса
(мой первый бутстрап с промежуточной версии без ноги-2). Кейсы:
mx-async-rethrow-alias ([R], клетка async rethrow-alias, долг аудита закрыт
105/105/0), try-catch/catch-alias-fallthrough ([R], sync UAF-поза). Дрейфа
голдов нет (09 172, 10-async 241, 04-ownership 244, 05/07 C-compare чисто);
sync throw-поза не изменилась (throw-suppression существовал и до фикса).
Follow-up подан: await-crossing alias (`const t = e; await x; throw t`) —
мистайп + непромоутен = invalid C, нужна промоушен+owner-семантика. Спека:
09-cleanup.md Ident-поза bullet (контракт borrow), 09-errors.md #375-буллет,
10-async-ownership §7.7 «Алиас catch-параметра» (включая известное ограничение
await-crossing).

Аудит окупился дважды прямо при написании: поймал ложный пин в моей же карте
(push-move = E002-кейс, не рост) и guard — две ошибки структуры (несортированный
ALL_CELLS, заглушенный N/A-чек). Готч: сьюты `test/spec/**` импортируют движок
и matrices из `test/` — уровни: `../../../../test-engine/src/engine.ts` и
`../../matrices/*` (ошибся на уровень вниз, движок падает Cannot find module).

Правило процесса (в 04-invariants.md + #429): фича, добавляющая значение оси
домена (вид storage, вид ресивера, вид выхода), обязана в том же коммите добавить
клетку/строку и кейс в карту. Аудит локальный (никакого gcc), сессия ~час.
Stage C (hard-fail по доменам) и stage D (оплата долга) — отдельные ишью; порядок
C-гейта: сначала array-store (класс #422 тёплый); долг error-exit-async — самый
дешёвый блок (10 кейсов, все mx-шаблоны уже есть в 09-errors/matrix).

**Stage C закрыт (гейт глобальный, не per-domain).** Планировавшийся поэтапный
роллаут (array-store первым) растворился: после #435 все домены 105/105/0 —
гейт сразу глобальный (П4: без переходного каркаса). Реализация: matrix-audit.ts
exit 1 на непокрытую клетку (rot и долг теперь одинаково громкие) + зеркало в
engine-сюите («stage C gate», guard 17/17). Красный прогон верифицирован:
временное удаление строки карты → оба механизма падают точно на дырявой клетке.
Смена процесса (04-invariants.md): красный кейс живёт в issue, клетка НЕ
определяется до фикса — определённая клетка без кейса роняет гейт; клетка+кейс
приходят вместе коммитом фикса (так реально ложились #432–#435).

## 82. Stage E / #447 E1 — домен throw-site: 4 клетки + три бага на зондах (2026-12-24)

Зонт #447 (оси stage E: throw-site, move, borrow, Arc/Weak, clone; стратегия
D-1 — честный маппинг готового корпуса, потом дописка дыр). E1 throw-site:
`throw-site:ctx={sync,async};site=...` — инвариант «бросок из любой позиции
try-тела доезжает до ближайшего catch, payload у ровно одного слота,
live-слоты смываются ровно один раз». Продукт асимметричен НЕ по ошибке:
**blocked-клетки не определяются до фикса** (правило stage C) — axes несут
комментарий-реестр blocked-поз с номерами ишью.

Зелёные клетки (4): sync top (`try-catch/sync-throw-catch-basic`), sync in-if
(`sync-throw-in-if`), sync in-loop (новый `mx-sync-throw-in-loop`, [R],
before=0/round/round/boom/rounds=2 after=0), async top (расширена запись
mx-async-multi-throw-loop вторым cell). Аудит 109/109/0, guard 18/18 (+1
продукт-тест throw-site), 09-errors 174.

**Матрица сразу отбилась: три бага, все найдены зондами до коммита.**
#448: catchless-try (finally-only) внутри объемлющего try/catch → ложный E415
«must declare throws» (match.ts:249 / async-stmt.ts:1577 — чекер не видит
объемлющий try). #449: await внутри if/loop в try-регионе деградирует в
«returns a promise, not a value» вместо предписанного спекой (10-async.md:922)
явного slicing-отказа — вне try-региона сообщение корректное. #450 (худший):
throws-call внутри control flow в try-теле — braced → ложный E415
(«use try/catch» при наличии try/catch; control-flow.ts:~399 `!ctx._throwsCtx`
не установлен в control-flow потомках try-тела), **braceless → молчаливое
проглатывание** (компилируется, catch не срабатывает, программа едет дальше —
p5-зонд: печатается unreachable, EXIT=0). Контроль: прямой `throw new` в тех
же позициях зелёный — баг на маршруте throws-call. Зонды в
`.tsclang-tmp/probe447/` (t2/p1..p6 — изоляция; красные input'ы blocked-клеток
там же, в корпус не кладутся).

Готча переноса строк: heredoc с `\n` даёт в файле двойной бэкслеш; лечится
одиночным `\n` в quoted-heredoc (дом-стиль), верифицировать `od -c` — sed-фикс
`s/\\n/\n/` превратил `\n` в реальный перевод строки и разорвал native-строку.

## 83. Stage E / #447 E2 — домен move: 31 клетка, transfer vs copy-store + 4 бага (2026-12-24)

E2 move: `move:src={local,param,const,ref,field,field-param,elem};pos={assign,arg,return,field,elem}`
— продукт 7×5−4 blocked = 31. Ключевая семантика оси: позиции делятся на
**destructive-transfer** (assign/arg/return — источник умирает: zero-out или
смерть фрейма; на них все запреты E003/E004/E007/E009/E016) и **copy-store**
(class-field store / array push — retain-copy + release-old, легальны из любого
читаемого источника). Ось `field` = чтение o.f с zero-out-владельцем
(let-локал/глобаль); `field-param` = this/value-param владелец; поле
const-владельца относится к оси `const`. `field×assign` покрыт ДВУМЯ механиками:
string-поле → retain-copy (`move-field`), array-поле → перенос хэндла + memset
(`move-field-let-array`). Массив-field store целиком — домен array-store, не move.

Кейсы: 16 новых (13 [R] + 3 [E]), 260 passed в 04-ownership; аудит 140/140/0;
guard +2 (move product, MOVE_NA membership). Спека: 04-invariants.md §4 (новый),
триаж §5. Ещё 4 бага на зондах (все до коммита, красные input'ы в issues):
#451 — Ref-источник в return/field/elem молча эмитит invalid C (`Inner _t = r`
при `const Inner *r`); #452 — `dst.push(src[0])` на `T[][]` вызывает
неопределённый `tsc_array_push_Array_Inner` + push-форма обходит E009-гейт;
#453 — store в class-field из поля param/this-владельца даёт паразитный E003
(let/const-владельцы той же позы — звуковая retain-copy); #454 (investigation) —
`return constBinding` молча легален и звук (let-init/arg/push — E003);
рекомендация: закрепить как легальное (Rust-паритет: move из non-mut биндинга).

Готчи: (1) node execSync с `PATH="..." gcc` префиксом на win32 молча врёт
(cmd.exe не парсит) — gcc-валидация только из Git Bash вручную; (2) regen.ts
берёт только директории с УЖЕ существующим expected.c — для нового кейса
создать пустой expected.c как триггер; (3) ручная gcc-валидация без -Wall
-Werror — runtime.h и неиспользуемые классы дают unused-шум, это не дефекты
кодогена (раннер так не компилирует); (4) expected.out пишется по факту
запуска скомпилированного бинарника, не по догадке.

## 84. Stage E / #447 E3a — домен borrow: caller/callee 5×4 + E128 (2026-12-25)

E3a borrow: две новые оси. `borrow-arg:src={let,const,ref,mut,arc};param={ref,
mut,owned,arc}` — спек-матрица 04-borrow.md оматричена напрямую, продукт 5×4−2
blocked = 18 (ok 9 / err 9): вид параметра определяет семантику вызова, владелец
кормит свой вид и downgrade, заём пере-заимствуется только в сторону (Ref→Ref,
Mut→Ref/Mut, Arc→Ref/Arc). `borrow-prim:pos={param,local,capture};kind={ref,mut}`
— E128, полный продукт 6/6 err, deny-set шире E106 (boolean/char/d32, дубль-кейсы
в карте). Итого домен владения: 164 клетки, 0 debt.

Кейсы: 9 новых (5 [R] + 4 [E]); 15 клеток закрыты существующими (mut-to-ref,
mut-from-let, move-to-fn/err-move-const-arg-e003/err-ref-to-owned-call —
двойные клетки move+borrow-arg, err-ref-to-mut-call, err-mut-to-shared-call,
arc/shared-to-ref, arc/err-shared-to-mut, 6× E128). 04-ownership: 269 passed;
аудит 164/164/0; guard +3 (borrow-arg product, NA membership, borrow-prim
product). Спека: 04-invariants.md §5 (новый; триаж переехал в §6). Пятый баг
этапа (зонд ДО коммита, красный input в issue): #455 — let/const → Arc-параметр
компилируется чисто, но эмитит значение в pointer-параметр (invalid C);
let-arc/const-arc клетки в BORROW_ARG_NA до фикса.

Готчи E3a: (1) gcc в Bash-харнессе ZCode НЕ работает даже с правильным PATH —
cc1.exe молча умирает (exit 1, пустой stderr); единственный рабочий путь —
`C:/msys64/usr/bin/bash.exe --login -c 'export PATH="/mingw64/bin:$PATH" && …'`
(см. packages/tests/test/runtime-smoke.ts и test-engine msys2.ts — там это
зафиксировано); (2) кейсы arc-домена лежат в `04-ownership/arc/`, не в
`ownership/` — аудит ROT ловит неверный путь в карте; (3) err-позы без вызова
fwd компилируются с диагностикой уже в теле функции (как существующие
err-ref-to-mut-call) — вызов не нужен.

## 85. Stage E / #447 E3b — домен borrow: tracking 4 осями (2026-12-25)

E3b закрывает остаток borrow-семантики четырьмя осями: `borrow-local:kind=
{ref,mut};from={let,const,ref-active,mut-active,field-const}` (правила 1–3
checker'а + E018; 9 живых из 10), `borrow-return:ret={ref,mut};src={param,
local,index}` (правило 2: побег заёма только из параметра; 6), `borrow-
quarantine:ret={ref,mut};act={read,write,method,via-result,scope-release}`
(Conservative Union: Ref-return карантинит только мутации E010, Mut-return —
тотально E011; 10), `borrow-await:kind={ref,mut};form={direct,closure}`
(правило 4, E019; 4). Итого +30 клеток (29 живых, 1 NA), домен владения:
193 клетки, 0 debt. ok 10 / err 19: читающая сторона Ref шире запрещающей
(Ref|const и Ref|ref-active легальны — immutability ≠ exclusivity, E013
запрещает только Mut).

Кейсы: 4 новых [R] (ref-from-let, ref-from-const, ref-quarantine-read,
ref-quarantine-method — все gcc-прогнаны через msys2-login-bash); 25 клеток
закрыты существующими кейсами по прочитанным input'ам (правило честности
#431): borrow-local 9 живых клеток на 14 записях (6 дубль-поз одного E014/
E012/E013 на разных синтаксисах), borrow-return 6 на 7 (ref/mut-return-single
несут двойную клетку return+via-result), quarantine 10 на 11 записях, await
4/4 в 10-async/borrow-await. mut-from-let получил вторую клетку (borrow-arg +
borrow-local, как move-to-fn). Шестой баг этапа (зонд probe8 ДО коммита,
красный input в issue): #456 — Ref при живом Mut компилируется чисто
(правило 2 проверяется односторонне); ref|mut-active в BORROW_LOCAL_NA.
@static-multi-mut осознанно вне продукта (побег из unique-Mut по построению
@static; пиннинг — static-multi-mut, строка в спеке). 04-ownership: 273
passed; аудит 193/193/0; guard +5 (17 total). Спека: 04-invariants.md §6
(новый; триаж → §7), сводка диагностик дополнена E010/E011/E012/E013/E014/
E015/E018/E019/E020.

Готчи E3b: (1) `cp dir/{a,b,c}/expected.c dst/` — brace-expansion даёт 4
источника с одним именем в одну цель: «will not overwrite just-created» —
копировать циклом с явным именем цели; (2) ось await НЕ 2×3: owned-capture
через await — не клетка, явный capture требует Ref/Mut-аннотацию (E020);
(3) консолидация deny-поз: один err-домен даёт несколько синтаксических поз
одной клетки (var-биндинг / аргумент / read-then-mutate) — пишутся дублями
в карту, как E128-дубли E3a.

## 86. Stage E / #447 E4 — домен arc/weak: 6 осей, баг утечки reassign (2026-12-25)

E4 оматричивает 04-arc-weak.md шестью осями: `arc-assign:rhs={new-arc,
handle,call,clone,field-read};form={init,reassign}` (правила retain/
transfer/borrow по виду RHS), `arc-field:act={store-new,store-null,
owner-death}` (field-таблица #394), `arc-death:slot={owned-primary,
owned-empty,owned-string-cascade,retain-copy}` (primary-slot death #394),
`weak-flow:act={create,upgrade-live,upgrade-dead,upgrade-cond,
upgrade-double,owner-death,deref-err}` (lifecycle Weak, E022), `arc-reject:
what={heap-class,pool-weak,primitive,unknown-type,move-method,print,
alloc-none}` (E106/E121/E016/E416/E301), `arc-escape:ret={arc,weak}`
(shared-return без карантина — не borrow-return). Итого 33 клетки
(28 живых, 5 NA), домен владения: 221 клетка, 0 debt; runner 04-ownership
274; guard +3 (20 total).

Седьмой баг этапа — **#457**: reassign в Arc-слот эмитит голый `=` без
drop-old release — displaced-блок течёт (все 5 RHS-поз дают after=1 при
корректном видимом выводе; чистая утечка, не порча данных). В позах handle/
field-read нет и retain нового → дисбаланс парности release. Init-половина
оси корректна (эталонные кейсы after=0). Красные кейсы удалены из корпуса
(позы в .tsclang-tmp/probe447e4), 5 клеток form=reassign в ARC_ASSIGN_NA —
прецедент MOVE_NA/BORROW_ARG_NA. Правило RHS по спеке: new/clone — свежий
блок refcount=1; handle — retain; call — transfer; field-read — borrow.

Кейсы: 1 новый [R] (arc-field-read-init — единственная непокрытая живая
клетка; чтение o.inner в свежий слот = borrow: `Inner *y = o.inner;` без
retain и без slot-cleanup, after=0); остальные 27 клеток закрыты
существующими кейсами по прочитанным input'ам (правило честности #431):
arc/ 32 кейса + 4 в ownership/ (err-shared-primitive, err-weak-primitive,
shared-return-no-borrow, weak-return-no-borrow) + дубли weak-поз upgrade-
dead ×4, primitive ×2, escape ×1. Спека: 04-invariants.md §7 (новый; триаж
→ §8, строка Arc/Weak оматричена), сводка диагностик += E022/E121/E301,
E106 расширен.

Готчи E4: (1) counters-зонд обязателен для Arc-кейсов с присваиванием —
видимый вывод не вскрывает утечку, только before/after live_arcs; (2)
compileTsc принимает ПУТЬ к .tsc, не исходник (probe10 упал с ENOENT,
путь = содержимое); (3) regen-фильтр не находит директорию без существующего
expected.c — пустой expected.c = триггер (уточнение известного правила);
(4) pnpm exec tsx поднимает cwd к workspace-корню — зонды запускать с
явным путём от корня.

## 87. Stage E / #447 E5 — домен clone: 4 оси, ноль багов (2026-12-25)

E5 закрывает Stage E: `clone-form:target={value,heap,arc};entry={method,fn}`
(два синтаксиса — одна deep-copy семантика; @heap/Arc — свежий блок со
сброшенным заголовком; 6), `clone-payload:what={13 категорий}` (примитивы/
string-retain/Y_clone-рекурсия/shape/string-тип/массивы ×4/@heap-nullable-
цепь/Arc-payload/рукописный-wins; 13), `clone-escape:via={field-let,
field-arg,field-array-return,elem-return}` (clone как обход E007/E009; 4),
`clone-gate:target={value,heap,arc,array};entry={method,fn}` (E025 на всех
входах; 8). Итого +31 клетка, домен владения: **252 клетки, 0 debt**; runner
04-ownership 277; guard +3 (23 total). Багов не найдено — единственный этап
E без красного (зонд probe11 прогнал 3 fn-позы гейта: все E025).

Кейсы: +3 новых [E] (err-{heap,arc,arr}-fn-clone-no-implements-e025 —
fn-половина гейта product'а была не покрыта; зонд до включения); остальные
28 клеток — существующие 27 кейсов clone/ по прочитанным input'ам (правило
честности #431): arc-clone-fields несёт двойную клетку nested-value +
arc-nested (в input есть и Y_clone-рекурсия, и Arc-payload); дубли:
trivial-clone/clone-cascade (value|fn), structured-clone (array-prim),
heap-destructor-cascade (heap-nullable). Спека: 04-invariants.md §8 (новый;
триаж → §9, строка Clone оматричена).

Итог Stage E (#447): 6 коммитов (E1–E5 + stage C gate ранее), 153 клетки
определено (140 живых + 13 NA), домен владения 112 → 252 клетки, 0 debt;
10 багов: #448/#449/#450 (E1), #451–#454 (E2), #455 (E3a), #456 (E3b),
#457 (E4); E5 — чисто.

## 88. #436 — sync throw дивертится в ближайший catch и в throws-фн, любой payload (2026-12-25)

**Рана** (найден зондом stage E1, §82): divert-условие требовало
`!ctx._throwsCtx && val.kind === 'New'` — прямой `throw` внутри try
throws-функции уходил в caller (её локальный catch = мёртвый код), а
`throw err` / `throw h.err` (не-New payload) в non-throws фн давали E415
вместо локального catch.

**Фикс** (control-flow.ts): divert срабатывает при живом `ctx._syncTryInfo`
независимо от throws-декларации (контракт `throws` покрывает только то, что
миновало все try — TS-семантика «local handler first»). Новое семейство
`_emitSyncTryThrowValue(stmt, val)` для не-New payload'ов + `_retainErrFields`
(retain-строки для goto-слота: `tsc_string_retain(slot.message)` +
String-extras; owned composite → null → E415). Ownership-таблица по источнику:

- **owned ident** — move: `_suppressCleanupFor` + `_markPoolVarMoved`,
  слот arm'а освобождает в конце тела;
- **borrow** (Member/Index) / **alias** (Ident без cleanup, re-throw
  catch-параметра) — retain-copy в слот: arm-end free безусловен в goto-форме
  (slot-leak дал бы double-free), владелец читает payload после try;
- **fresh expr** — move как ctor-форма;
- **upcast** (подкласс → `catch (e: Error)`): move → `X _up_N` + `_upcastReleases`
  + `slot = _up_N._base` + msgOwned; borrow/alias → `slot = errC._base` +
  retain message (extras остаются с владельцем);
- **bare arm**: move/fresh умирает в точке броска (temp + free), borrow/alias
  просто goto.

No-arm: throws-фн → `return false` (провал в propagation-путь — там свой
контракт), non-throws → E415 как раньше.

**includeMainScope** (codegen.ts): `_hasCleanupFor`/`_suppressCleanupFor`
сканировали только `b >= 1` — top-level owned-локалям main-скоуп (level 0)
был невидим (alias-классификация давала утечку after=1). Opt-in параметр
`includeMainScope`, включается только из divert на top-level (`!ctx.inFunction`)
— внутри функции name-based матчинг мог бы перепутать локал с одноимённым
top-level var'ом.

**`g()?` в try = поза голого вызова**: Propagate-unwrap в двух местах —
`_isThrowsCallStmt` (routing: ExprStmt/Assign.right/VarDecl.init → Result-форма
вместо escape) и pose-detection в `_emitTryCatchResult` (match.ts).
Autoprop-ошибка уходит в локальный catch, не в caller.

**Готча тестов**: top-level стейтменты (включая native) эмитятся в C main()
ДО вызова `_tsc_main()` — кейсы со счётчиком RC пишутся БЕЗ `function main()`,
всё top-level, native последним (конвенция 09-errors/cleanup). С `function
main()` счётчик печатался первым.

**Границы**: expression-position `g()?` (напр. `foo(g()?)`) в try остаётся
escape — known limitation (в issue #436); guard E415 «throw в try с
throws-call» — территория #450 (mixed-try).

**Тесты**: +9 кейсов 09-errors/try-catch/sync-throw-*: ident-catch,
ident-catch-throws-fn, new-catch-throws-fn, borrowed-catch-throws-fn,
autoprop-try-catch, catch-heap-local, upcast-base-arm,
borrowed-upcast-base-arm, bare-arm-catch — все [R] с after=0 (RC-баланс).
09-errors 183; регрессии: 04-ownership 277, 10-async 241+1 skip,
05-control-flow 61, 14-stdlib 73, 13-build+07-classes 330. Спека: 09-errors.md
блок «#357, #436» переписан.

## 89. #437 — throw как move-точка чекера + ось move:pos=throw (2026-12-25)

**Рана** (issue #437, спутник #436): `throw x` не регистрировался как
move-точка — чтение `x` после throw компилировалось молча (без E002), зонд
показал реальное исполнение чтения (harm, не только unsound-тишина).

**Фикс** (codegen.ts): `ctx._markThrowMoved(val)` — помечает thrown Ident
(`_moved/_movedLine/_movedSourceNode`) по образцу assign/arg/return; покрывает
owned idents И re-throw alias (catch-param: единственная ссылка уезжает вверх).
5 сайтов вызова: sync divert (`_emitSyncTryThrowValue`), throws-propagation
(throw-not-new), tsc_throw fallback, async try-divert + async propagation (обе
в `_emitAsyncThrowStmt`). **Готча: вызывать строго ПОСЛЕ `exprToC`** — пометка
раньше упадёт E002 на самом throw-сайте (само выражение бросания читает ident).

**Семантика pos=throw по источникам** (зафиксирована в оси): local/param —
move (re-read → E002); const — легальный move-out, **не** E003 (фрейм умирает
вместе с биндингом — асимметрия та же, что у `return`, противоположность
assign/arg; пиннинг `throw-const-owned`); ref → E415 (Ref — не Error-класс,
честный отказ, живая err-клетка по прецеденту ref;pos=arg=E016);
field/field-param/elem — borrow retain-copy (#375/#436): владелец сохраняет
payload читаемым, throw-сайт для них — borrow-exit, не transfer.

**Ось**: MOVE_POSITIONS + `'throw'` → 7×6−4 NA = **38 живых клеток** (было 31,
+7). coverage-map: +2 продукта (`throw-const-owned`, `err-throw-ref-e415`) и
5 существующих кейсов зачислены на новые клетки (sync-throw-ident-catch,
throw-param-owned, throw-borrowed-member, sync-throw-borrowed-catch-throws-fn,
mx-sync-rethrow-array-elem). `expectedKindOf`: throw-ветки для
const/field-param/elem.

**Тесты**: +6 кейсов 04-ownership/ownership: err-throw-read-after-e002,
err-throw-rethrow-read-after-e002, err-throw-divert-read-after-try-e002
(чтение после try, harm-форма), throw-const-owned [R], throw-param-owned [R]
(оба after=0), err-throw-ref-e415. 04-ownership 283; guard-сьюты матриц 34/34;
регрессии: 09-errors 183, 10-async 241+1 skip. Спека: 04-invariants.md §4 —
throw-абзац + throw в destructive-transfer + счётчики 12/12, 6/6, 3/3, 6/6,
5/5, 6/6; death-строка называет throw; 09-errors.md — предложение про E002
после throw в #436-блоке.

## 90. #448 — catchless try внутри объемлющего try/catch: диверт вместо E415 (2026-12-25)

**Рана** (issue #448): внутренний `try { fail() } finally { ... }` без catch
внутри объемлющего try/catch той же функции давал ложный E415 «must declare
'throws'» — обработчик был рядом, компилятор его не видел. Обе ветки:
sync (match.ts:249) и async (async-stmt.ts:1577).

**Фикс sync** (match.ts, catchless-ветка Result-модели): при живом
`ctx._syncTryInfo` (внешний divert-try оставляет его на время тела) каждый
класс errTypes матчится по `_coversErrClass` против arms внешнего try.
Divert-эмиссия между happy-блоком и propagation: `if (!res.ok) { [tag-цепочка]
arm.varName = res.error[._i|._base]; goto _catch_K_A; }` — goto перепрыгивает
`Result_free`, побитовая копия в слоте arm'а = единственный владелец. Формы
bare/base-upcast/direct — по образцу #436 (`_upcastReleases`,
`arm.msgOwned=true`). Owned-композитные поля у base-arm → класс считается
uncovered (throw-контракт ответит E415).

**Фикс async** (async-stmt.ts, catchless-ветка): при живом внешнем async try
(`_asyncTryCatchDivert !== null`) и finally без await (`_containsAwaitHost`)
регистрируется `_asyncCallDivertSites` для ВНЕШНЕГО try (K внешний): rewrite
вшивает `if (!slot.ok) { внешний_слот = repack; goto внешний_errLabel; }`,
классы попадают в collected внешнего — его catch-валидация работает как
раньше. await в finally → старый маршрут `self->_result` (case-split уводит
из скоупа локального слота).

**Propagation после диверта**: непокрытые классы — прежний контракт.
`uncovered0: {cls, idx}[]`; одиночный остаток репакается из union-члена
`._idx` c подменённым calleeSym (`_resultErrTypes:[cls]`) — `_wrapErrForCaller`
не отличает. **Готча-регресс**: условие propagation = `(divertArms===0 &&
uncovered0===0) || uncovered0>0` — чистый `propAll0` (catchless без внешнего
try) обязан попадать в старый путь (res.error + calleeSym целиком), иначе
молча теряется propagation-блок (ловится mx-sync-finally-no-catch c-compare).
Строгий union-поднабор (>1 непокрытых при частичном диверте) — громкий E415
«union subset … not supported yet» (перенумерация тегов не реализована).

**Клетки/кейсы**: THROW_SITES +`nested-try` (sync+async) → throw-site 6/6.
+5 кейсов: mx-sync-nested-finally-divert [R], mx-async-nested-finally-divert
[R] (дефолтный polling-скедулер, без libuv), mx-sync-nested-finally-mixed [R]
(гибрид: divert покрытых + propagation остатка через `._1`, after=0),
err-catchless-nested-uncovered [E], err-catchless-nested-partial [E].
09-errors 188, 10-async 241, 04-ownership 283; guard 34/34. Спека:
09-errors.md #448-абзац, 09-cleanup.md исключение в #350-блоке,
04-invariants.md строка throw-site 6/6, 10-async-ownership.md try-без-catch.

**Готча окружения**: async-зонды на дефолтном скедулере линкуются голым gcc
(никакого `-luv`); libuv нужен только профилю `--async libuv`. `async
function main()` — точка входа (кейс-паттерн async-main). E415-проверка
catch-типа внешнего async try работает ДО divert — async-непокрытие не
требует отдельного скрининга (sync-скрининг приходится делать руками, см.
uncovered0).

## 91. #449 — await в control flow try-региона: громкий E415 вместо деградации (2026-12-25)

**Рана** (issue #449): `await` внутри if/loop, окружённых try-регионом,
деградировал в вводящее в заблуждение «returns a promise, not a value» —
финальный fallback `_emitAsyncStmt` молча проваливал стейтмент в синхронный
эмиттер. Guard существовал только в If-ветке (прецедент #374).

**Диагностика сузила рану** (зонды probe449 a1-a5): if-позы уже зелёные —
guard в If-ветке срабатывает и внутри try (if-текст); loop БЕЗ try-региона —
полноценный slicing (`_collectAwaitStates` обходит тела циклов: case с
условием/init → case poll → for_N_cont → конец итерации), легален и без
throws, и с throws; loop без try без throws — честный E415 throws-контракта
(#355). Единственная рана — loop ВНУТРИ try-региона: диверт-протокол
catch-слота не совместим со slicing-кейсами, эмиссия падала в fallback.

**Фикс** (async-stmt.ts, финальная ветка `_emitAsyncStmt`): перед
`ctx.visitStmt` — `_containsAwaitHost([stmt])`; при true — громкий E415
`"await" inside a loop body|a labeled block|this construct is not
supported yet: hoist it above the …(loop|construct) (async state-machine
slicing is not implemented)"`. ForOf-await разобран раньше (своя ветка) —
guard его не задевает. Автолифтинг выражений продолжает работать над
конструкцией.

**Кейсы**: err-await-in-loop-in-try [E] (поза loop в try), err-await-in-
if-in-try [E] (пиннинг: if-текст внутри try-региона — историческая рана
#374 не возвращается). 10-async 243, 09-errors 188. Спека: 10-async.md —
новый буллет про loop-позу (вне try поддержан, внутри try E415 + guard
fallback); 04-invariants.md и ownership.ts — формулировки «деградирует» →
«громкий E415». Клетки `throw-site:ctx=async;site={in-if,in-loop}`
остаются красными до реализации slicing — но теперь с честным отказом (П6).

## 92. #450 — sync throws-call в control flow try-тела: диверт вместо ложного E415 / молчаливого проглатывания (2026-12-25)

**Рана** (issue #450, двойной корень): вызов throws-функции внутри
`if`/loop в try-теле. (а) Braced: ExprStmt-чекер
`!ctx._throwsCtx && !ctx._inMathTry && expr.kind === 'Call'` не видел живой
`ctx._syncTryInfo` (ставится на эмиссию try-тела, жива в потомках) → ложный
E415 «requires error handling». (б) Braceless: If-кейс «Inline (no else)»
пихал консеквент через `ctx.exprToC` напрямую `if (test) exprC;` — минуя
ExprStmt-обработчик: Result отброшен, catch молча не срабатывает.

**Диагностика сузила рану** (probe450 a1-a4/p4): async-позы НЕ были раной —
await закрыт #449 (громкий E415), прямой throw в async if/loop работал;
sync прямой throw (p4) работал. Рана — только sync throws-call в control
flow try-тела (функции и методы).

**Фикс** (control-flow.ts): divert-ветка в ExprStmt-кейсе при живом
`ctx._syncTryInfo` и `symLike._isThrowsFunc` (symLike: SymbolInfo |
MethodInfo — у MethodInfo есть `_resultErrTypes/_resultType/_resultIsVoid/
_resultValueType`, `_wrapErrForCaller` читает только `_resultErrTypes` →
методы приземлились бесплатно). Вызов → `_res_N`; скрининг
`_screenSyncDivertArms` (матчит классы по `_coversErrClass` против arms,
upcast-arms — `_upcastReleases`-гейт) и эмиссия `_emitSyncDivertArms`
(`if (!_res_N.ok) [tag-цепочка] { _caught_K_A = …; goto _catch_K_A; }`)
выведены из #448-кода match.ts в control-flow.ts — разделяются обоими.
Гото перепрыгивает `Result_free` → слот arm'а = единственный владелец.
Uncovered: точный E415 «throws … inside try propagates …: no enclosing
catch clause matches» (без throws) / propagation-остаток (репак из
union-члена `._idx`; поднабор >1 — громкий E415 по правилу #448).
Value-плечо не-void: `droppedValueRelease` на happy path. Braceless-поза:
guard `!_bareThrowsCallExpr(ctx, consequent.expr)` в If-кейсе — bare
throws-call форсируется в блочную форму.

**Готчи**: (1) ESM-цикл control-flow ⇄ match осознанный — оба экспортируют
function declarations (hoisted), безопасен в рантайме; закомментирован в
импорте. (2) `droppedValueRelease` в match.ts возвращает строку С `;` —
не срезать `;` при инлайне в `if (res.ok) { … }` (валидный C требует её).
(3) Раннер через dist → `pnpm build` перед прогонами.

**Кейсы**: sync-throwcall-in-if / -in-if-braceless / -in-loop /
sync-throwcall-method-in-if / sync-throwcall-partial [R],
err-sync-throwcall-uncovered [E]. 09-errors 194 (+6), 04-ownership 283,
10-async 243, ownership-matrices 28. Спека: 09-errors.md — #450-фраза в
divert-блоке (#436/#437) + перекрёстная ссылка в #448-блоке;
04-invariants.md стр. 90 (throw-site: call-вариант дивертит, красная поза
только async await #449). Матрицы: coverage-map +7 записей, ownership.ts —
комментарий приземлён.

## 93. #451 — borrow в owned-слот (return/field/elem): E016 вместо invalid C (2026-12-25)

**Рана** (issue #451): `Ref<T>`-параметр в transfer-позициях вне
assign/arg не проверялся и эмитил указатель там, где нужно значение:
`return r` → `error: incompatible types`; `h.inner = r` →
`Inner _tsc_tmp = r`; `xs.push(r)` → `Inner _v_ = r`. Диагностика сузила:
Mut/Arc-параметры в тех же позах — та же рана (зонды mut-return/arc-return).

**Фикс**: хелпер `_checkBorrowIntoOwnedSlot(node, slotCType)` (codegen.ts)
— Ident с `isRefParam`/`isMutParam`/`isArc` в НЕ-указательный слот → E016;
указательный слот (`X *`) хэндл легально хранит (Arc-элементы, nullable).
Три точки вызова: Return (control-flow.ts, `!isRefReturn && !isMutReturn`,
перед `_checkMoveOutOfOwner`), field-store (assign.ts, в блоке
Member+Ident-object pre-checks), push (method-dispatch.ts, голова цикла
`_pushItems`). E016-текст расширен до позиционно-нейтрального:
«cannot move {borrow_type} '{name}' into an owned slot» (старый
«cannot pass … as owned parameter» врал вне arg-позы); обновлены 3
пиннинга в expected.error.

**Готча**: в field-store проверке — `ctx._fieldTypeCType(f)`, НЕ
`ctx.resolveType(f.typeAnn)`: resolveType для nullable-поля даёт side-effect
`_ensureOptStruct` (opt_X в выводе → 4 красных nullable-field-* кейса
07-classes, c-compare сдвиг строки). `_fieldTypeCType` кэширует (`_fctype`)
и nullable-user-class пиком без resolve.

**Кейсы**: err-{ref,mut,arc}-return-e016, err-ref-field-store-e016,
err-ref-elem-push-e016 (04-ownership/ownership, [E]). 04-ownership 288 (+5),
07-classes 105, 08-collections 341, 06-functions 140, 05-control-flow 61,
matrix-audit: 264 cells, 0 debt (3 #451-долга закрыты). Спека:
04-invariants.md строка 121 — `move:src=ref` покрыто 6/6. Матрицы:
MOVE_NA −3 записи, coverage-map +5.

## 94. #452 — push во вложенный слот `T[][]`: эмиттеры + гейты E009/E007/E003 (2026-12-25)

**Рана** (issue #452): `dst.push(src[0])` на `Inner[][]` эмитил вызов
несуществующего `tsc_array_push_Array_Inner` (invalid C — gcc implicit
declaration); E009-гейт push-сайта не покрывал элемент-массив. Легальный
`dst.push(local)` тоже не имел эмиттера: ensure-блок push-кейса гейтился
`_pushDecBase || ctx.classes.has(et) || _isArcPtrType(etC)` — `Array_Inner`
не класс → макросы не ensure-ились, включая free (cleanup-вызов
`tsc_array_free_Array_Inner(&dst)` висел без определения).

**Фикс** (method-dispatch.ts push-кейс, 4 правки):
1. ensure: `|| et.startsWith('Array_')` — free-генератор УЖЕ имел #394-ветку
   (static inline FUNCTION, не макрос — макрос-в-макросе ребиндит `_a_`;
   рекурсивно ensure-ит внутренний struct+free, форвард-декларирует inner
   class _free); push-макрос generic и звук для Array_-et (retains пусты —
   `_classRetainCalls` не класс).
2. E009/E007-гейт ДО ensure: только `et.startsWith('Array_')` (слот) +
   `expr.kind === 'Index' || 'Member'` → `_checkMoveOutOfOwner`. НЕ звать
   полный чек для плоских слотов: класс-элемент Index-пуш (`xs.push(src2[0])`,
   `xs: Inner[]`) — звуковая retain-копия, Index-ветка дала бы E009 (Inner
   имеет _classFreeFn). Member → E007 «cannot move out of field 'box.arr'»
   (#384-контракт; зонд до фикса: double free, exit≠0, stdout-буфер потерян).
3. const-гейт идент-источника расширен `(_pushCls || _pushIsArr)`: const
   массив → E003 / strict W008 (тот же контракт, что #360 move-decl;
   `_moveZeroableC(Array_*)` = true — interior-mutable, C-const снят).
4. zero-out расширен `(_pushCls || _pushIsArr)`: `local = (Array_Inner){0}`
   post-stmt (форма `_zeroC` уже корректна; C-const на массивах нет —
   запись легальна). `_moved`-маркинг для Array_ уже стоял.

**Готча matrix-audit**: клетки `move:src=elem;pos=elem` и `src=field;pos=elem`
несут контракт ПЛОСКОЙ позы (expectedKind 'ok', retain-copy); аудит запрещает
смешение ok/error в одной клетке («kind mismatch»). Вложенные err-кейсы в
coverage-map НЕ мапятся (кейсы в корпусе, фаза 08-collections); вложенная
семантика — в комментарии move-оси ownership.ts. Расширение оси
(src=elem-nested) — раздувание ради 2 клеток, отклонено.

**Кейсы**: err-nested-elem-push-e009 ([E] E009), err-nested-field-push-e007
([E] E007), nested-arr-elem-push ([R] `1\ny`, gcc-компиляция через MSYS2).
08-collections 344 (+3), 04-ownership 288, 07-classes 105, 06-functions 140,
05-control-flow 61, matrix-audit 264/0 debt, typecheck clean. Спека:
08-arrays-ownership.md — новый раздел «Push во вложенный слот (#452)»
(таблица источников, зеркало «Передачи в функцию»). Матрицы: комментарий
elem-оси переписан, coverage-map +1 (nested-arr-elem-push → local;pos=elem).

## 95. #453 — «паразитный E003» на field-param store: раны НЕ БЫЛО, зонды врали (2026-12-25)

**Диагноз**: изолированные позы `h.inner = o.inner` (o — параметр) и
`h.inner = this.inner` компилируются звуковой retain-копией, C идентичен
зелёному контролю (`{ Inner _tsc_tmp = o.inner; tsc_string_retain(...);
Inner_free(&h.inner); h.inner = _tsc_tmp; }`). Оригинальные зонды #447 E2
падали E003 на **by-value-аргументе вызова** (`copy(o, h)` с `const o`,
`s.transfer(h)` с `const h` — caret 17:91/27:16 на аргументе), что есть
документированный контракт #355/borrow-arg (const не транслируется by-value),
а не поле-стор. Наивный изолят с чтением после вызова ловит E002 use-after-move
(by-value callee-мув) — тоже контракт. Мораль: при атрибуции ошибок смотреть
ТОЧНЫЙ caret, а не строку заголовка.

**Изменения**: [R]-кейс move-fieldparam-field (обе позы, `x\ns`); MOVE_NA
очищена (запись field-param;pos=field удалена) → 265 клеток; expectedKindOf:
field-param;pos=field → 'ok'; комментарий elem-оси и в move-fieldparam-elem
обновлены; спека 07-classes-ownership.md — строка таблицы «store в class-field
из поля: retain-copy + free-old, владелец-источник не влияет» (#453).
Счётчики: 04-ownership 289 (+1), matrix-audit 265/0 debt. Компилятор НЕ менялся.

## 96. #454 — return из const: закреплён как легальный move-out (вариант 1) (2026-12-25)

**Решение issue (investigation)**: принят рекомендованный вариант 1 —
`return a` / `throw a` из const легальны в любом режиме. Обоснование: слот не
перепривязывается, значение читается однократно в точке смерти фрейма,
double free нет, zero-out не нужен (cleanup фрейма подавлен). Rust-аналог:
move из non-mut binding. Реализация и так себя так вела; матрица
(expectedKindOf const;pos=return/throw → 'ok') и кейсы (move-const-return,
throw-const-owned) уже пиннили поведение.

**Спека**: 04-const-vs-let.md — пример `return u` из const + пункт списка
«легальный move-out (#437, #454)»; 16-compiler.md W008-строка — «НЕ
применяется к move-out на выходах из фрейма (return/throw)». Компилятор и
тесты НЕ менялись (позиция уже покрыта).

## 97. #455 — plain owned value в Arc<T>-параметр: E015 вместо invalid C (2026-12-25)

**Рана**: `toShared(u)` где `u: Box` (let/const), параметр `x: Arc<Box>` —
колл-сайт эмитил `toShared_arc_Box(u)` (значение в pointer-параметр, gcc:
incompatible type). Тот же путь у методов: `h.take(u)` → `Box_take(&h, u)` —
method-путь вообще не имел Arc-гейта (даже Ref/Mut проходили молча).

**Фикс**: общий гейт `_checkArcParamArg(ctx, param, arg)`
(method-dispatch.ts, рядом с `_resolveMarkableParams`) — три E015-ветки:
Ref→Arc (incompatible borrow types), Mut→Arc (mutable borrow cannot become
shared reference), plain owned (`!isArc && !ctype.endsWith(' *')` → «plain
owned value, not an Arc<T>»). Вызовы: (1) call-dispatch.ts — инлайн-блок
заменён на хелпер (+1 импорт, цикла нет: method-dispatch не импортирует
call-dispatch); (2) methodCall — новый `_methodAstParams` (из него
рефакторён `_methodParamTypes`: extract → delegate), гейт гонится по
`_maptForC` с тем же slice-выравниванием, что `_mptForC`. Идемпотентен к
`this`-параметрам, spread и не-Ident аргументам. Указочные ctype
(`@heap`/pool) — прежний пермиссивный путь (вне borrow-arg осей).

**Готч**: `isArc` ставится и на Arc-локали (vardecl.ts), и на Arc-параметры
callee (func.ts:587) — ветка `!s.isArc` не задевает легальный re-share;
arc→arc остаётся зелёным.

**Изменения**: кейсы err-{let,const}-to-shared-call-e015; BORROW_ARG_NA
очищена → 267 клеток / 0 debt; coverage-map +2; заголовок домена borrow-arg
дополнен (E015 to Arc у let/const); спека 04-borrow.md — примечание к
реализации (#455) + код ошибки в примере. Счётчики: 04-ownership 291 (+2),
05/06/07/08 без изменений, matrix-audit 267/0 debt.

## 98. #456 — Ref при живом Mut: E014 симметрично + две попутные раны (2026-12-25)

**Рана**: `const r: Ref<Box> = b` при живом `m: Mut<Box> = b` компилировалась
чисто — правило 2 (Mut+Ref взаимоисключающи) проверялось односторонне
(Mut-при-Ref → E014, обратный порядок молчал).

**Фикс (3 правки)**: (1) vardecl.ts Ref-Ident-ветка — гейт
`if (srcSym._mutBorrowedBy) throw E014` перед `_trackRefBorrow` (зеркало
Mut-ветки ниже); (2) **утечка флага заёма** — borrow-tracker.onScopeExit чистил
опечатанное `_mutBorrowed` вместо `_mutBorrowedBy`: Mut из мёртвого скоупа
«жил» вечно → ложные E012/E014 позже. Мёртвое поле `_mutBorrowed` удалено из
SymbolInfo (жило только через `[key: string]: any`); (3) **`const m: Mut<T>`
ломал запись** — varDecl-квалификатор `const` протекал на pointee:
`const Box *m` → `m.value = 5` = invalid C (gcc: read-only object). Для
объявленного `Mut<T>` квалификатор гасится (resolveType уже кодирует
константность: Mut → `T *`, Ref → `const T *`; Mut-параметры и так эмитили
`Box *`).

**E014-диагностика** переписана нейтрально к направлению («cannot borrow
'{name}' — a Mut<T> and a Ref<T> cannot be active on it at the same time»),
body показывает оба порядка. Корпус пиннит только `error[E014]` — смена
текста безопасна.

**Готча на будущее**: `[key: string]: any` в SymbolInfo прячет опечатки в
ad-hoc полях — при добавлении borrow-флагов декларировать их явно.

**Изменения**: кейсы err-ref-while-mut-e014 ([E]) + ref-after-dead-mut ([R],
`5`, пин scope-release: `Box *m` в блоке → `const Box *r` после);
BORROW_LOCAL_NA очищена → 268 клеток / 0 debt; coverage-map +2; спека
04-borrow.md (правило 2 — оба порядка + код ошибки) и 04-invariants.md
(строка ref-при-mut → покрыто). Счётчики: 04-ownership 293 (+2), 05/06/07/08
без изменений.

## 99. #457 — Arc reassign: drop-old release + retain/transfer/borrow по RHS (2026-12-25)

**Рана**: присваивание в уже инициализированный Arc-слот эмитилось голым
C-store: displaced-блок никогда не релизился (after=1 во всех 5 RHS-позах);
handle-поза дополнительно без retain (двойной release на scope-exit),
field-read — borrow-copy в cleanup-слот (лишний release чужого владения).

**Фикс — `_tryArcLocalAssign`** (arc-helpers.ts, вызов из assignToC после
Ident-гейтов/E001): перехватчик всего стейтмента по образцу
`_tryArcFieldAssign`. RHS-позы: new → alloc в temp + ctor/дефолты + drop-old;
handle (isArc-Ident того же inner) → retain-первым (self-assign безопасен) +
drop-old; Call (вкл. clone/upgrade) → temp + drop-old + transfer; Member
field-read → drop-old + borrow; null → drop-old + NULL. Не-Arc RHS → false
(generic-путь, прежнее поведение).

**Состояния владения слота** (триада, флаги на SymbolInfo через index
signature): `_arcShareRef` (retain-копия: cleanup release-only, drop-old
release-only — ресурсы pointee принадлежат primary) / `_arcBorrowSlot`
(field-read|null: cleanup снят, дропать нечего) / default primary (X_free +
release). vardecl handle-init помечает `_arcShareRef`. Каждый reassign
ресинкает cleanup: `ctx._arcCleanupRemove(name)` (новый метод codegen.ts —
точный матчер двух форм регистрации, в отличие от substring-широкого
`_suppressCleanupFor`) + `_registerSymCleanup` нужной формы. Один слот может
гулять primary → share → primary → borrow (пин arc-reassign-ownership-walk).

**Готча**: `_registerSymCleanup` кладёт в фрейм ОБЪЯВЛЕНИЯ слота (не текущий
блок) — слот, объявленный вне цикла, не релизится на каждой итерации.
CLI `build` сгенерил CMakeLists.txt в кейс-папках — удалять после генерации
expected.c. `tsc_arc_release` не NULL-safe — все drop-old NULL-guarded.

**Изменения**: 6 [R]-кейсов arc-reassign-{new,handle,call,clone,field-read,
ownership-walk} (after=0); ARC_ASSIGN_NA очищена → 273 клетки / 0 debt;
coverage-map +6 записей; спека 04-arc-weak.md (таблица +4 reassign-строки,
абзац «состояния владения и ресинк cleanup») и 04-invariants.md (reassign →
покрыто 5/5). Счётчики: 04-ownership 299 (+6), 05–08 без изменений.

## 100. #443 — T[N]: E427/E428 — диагностики вместо invalid C на поверхности (2026-12-25)

**Рана** (gcc-зонды pa–pd): `T[N]` — голый C-массив без `Array_`-заголовка,
но `sym.isArray=true` завёл его в Array_-switch methodCall: 7 нерастущих
header-методов (pop/fill/sort/reverse/indexOf/join/slice) → макросы на
голом массиве; `&a` в `Array_T*`-параметр (Mut/Ref/by-value) →
`int32_t(*)[3]` incompatible pointer; параметр, объявленный `i32[3]`,
распадается в C-скаляр (resolveType роняет массивность: символ получает
ни isArray, ни isFixedArray) — тело молча обходит все массивные гейты;
то же в lambda (hoistArrow, отдельный эмиттер от hoistClosure).

**Фикс — два кода, пять точек входа** (П6: немедленная диагностика;
per-method C-array реализации и widening — дизайн-фоллоуап #443):
- **E427** «array method on a T[N]» — method-dispatch.ts после sym-lookup:
  `sym?.isFixedArray && sym?.isArray && !_fixedNGrowthProps.has(prop)`.
  Готча: ростовые (push/unshift/splice/resize/reallocate) идут мимо
  E427 в свои case-ветки к E426 — иначе E427 съедает более специфичный
  код ошибки (#438-тесты падали).
- **E428** «T[N] crossing a function boundary» (параметризуемый detail):
  (a) call-dispatch.ts после `_checkArcParamArg` — аргумент-Ident c
  isFixedArray в параметр с C-типом `Array_*` (три формы: by-value/Ref/Mut);
  (b) func.ts emitFuncBody + visitExtensionFunc — параметр-декларация
  `TypeFixedArray`; (c) closures.ts hoistClosure и (d) new-expr.ts
  `_hoistArrowImpl` paramStrs — те же декларации в closure/lambda.
  Лямбды идут через ДВА разных эмиттера: `hoistClosure` (`_closure_N_fn`)
  и `hoistArrow` (`_lambda_N_ret`) — гейт нужен в обоих.

**Поверхность T[N] теперь**: индексированные чтение/запись в пределах N,
`.length` (dispatch `(size_t)N`), литерал ровно N элементов; рост — E426;
остальное — E427/E428.

**Тесты**: 12 [E]-кейсов 08-collections/arrays/err-fixed-n-* (7 методов,
to-mut/to-ref/to-value-param, param, lambda-param); 08-collections 356
(+12). Спека: 08-arrays.md (2 абзаца + статус-скобка у Ref/Mut-подтипирования
— цель дизайна помечена, текущее поведение E428), 04-invariants.md fixed-n
строка. coverage-map без изменений (новые кейсы — не array-store клетки,
matrix-audit 273/273/0).

## 101. #445 — async value-плечья группы Promise.all: promoted-слоты + fixedArrayFields + сиблинги divert (2026-12-25)

Корень: scan.ts VarDestructArr типизировал promise-all-элементы generic-веткой
(`int32_t`) → liveness-фильтр демоутил → эмиттер биндил владеющие значения в
C-локали кейса без release/cleanup. Обе дыры issue (group-extraction +
local-bind) и раны tuple-формы сходятся в него.

Механика фикса:
- **scan.ts**: promise-all-ветка в VarDestructArr — элементы в bodyFields с
  типом value-плеча item'а (sub → `innerResultCType` Result'а, eager →
  `_eagerItemInfo().inner`). Типизация через promotedTypes чинит и
  использование после bind.
- **async-stmt.ts**: release-on-overwrite в 4 точках записи (деструктура
  sub/eager, tuple `_data[j]` — eager-элементы без release: заём stored
  promise). Интерфейс `AsyncSub` дополнен `innerResultCType?: string | null`
  (значения `_asyncFuncs` его несут, scan читал и раньше).
- **Сиблинги divert**: `_groupSiblingReleases(...)` — release каждого
  ok-сиблинга k≠j (Result-item → guard `if (_result.ok)`, non-Result — без
  guard). Вшиваются: `_emitAsyncAutoprop(..., pre)` (вне try) и
  `_recordDivertSite(..., siblingReleases)` → rewrite consumer. ГАТЧА:
  bind-слот сайт пропускался (`site.idx === bindIdx; continue`) — теперь
  wrap'ит свой plain goto вокруг релизов (без struct move — union уже на
  месте). Это была отдельная утечка в divert-пробе (after=3 при after=2).
- **async-emit.ts**: категория `fixedArrayFields` для `имя_data[N]`-полей с
  владеющим ctype (регекс до скалярных категорий!) — раньше попадали в
  stringFields как скаляр: OOB-релиз `t_data[len]`. Cleanup эмитит цикл
  `for _ci 0..len-1`.

Тестовый паттерн (ВАЖНО): счётчики утечек — в отдельном `main` вокруг
`await churn()`: native-printf в теле async-fn исполняется ДО `_cleanup`
(слоты живут до конца функции — контракт #432/#433), churn-обёртка даёт
after=0. Голды: group-extract-string-{loop,divert}, tuple-string-loop,
await-string-loop-overwrite (дыра 2 — уже работала по #432, locked).

Матрица: ось error-exit стала асимметричной (паттерн throw-site):
`ERROR_EXITS_ASYNC_ONLY = ['group-divert']` — sync-крест не генерится, нет
вечного долга. По пути чинены 4 протухших пина NA-счётчиков в guard-тесте
(#455/#456/#457 опустошили таблицы, пины не обновились — мой долг прошлой
сессии). Спека: 09-cleanup.md bullet #445, 10-async-ownership.md §7.2
(писатели), §7.3 (fixedArrayFields), §7.7 (сиблинги divert). Счётчики:
10-async 247 (+4), все фазы зелёные, guard 28/28.

## 102. #446 — await-crossing catch-param alias: поза уже гейтится E415, запинена E-кейсом (2026-12-25)

Investigation-исход: тихого invalid C из issue больше нет — fallback-guard
`_emitAsyncStmt` (семейство #449/#450) отвергает ЛЮБОЙ await внутри catch-арма
с E415 «slicing is not implemented» (проверено пробами: точная поза issue и
голый `await other();` в арме). Существующие slicing E-кейсы покрывали
if/if-in-try/loop-in-try, но НЕ catch-arm — добавлен
`10-async/promise/err-catch-alias-await-arm` (точная поза issue, expected.error
с текстом гейта + кодом, как у slicing-соседей).

Дизайн на будущее (когда slicing арма появится): алиас catch-параметра,
пересекающий await, — переход borrow → owned через границу resumption:
промоушен class-типа в поле SM требует retain при входе в поле +
release-on-overwrite у каждого writer'а (образец #433/#445). Плюс типизация:
scan.ts:188 тайпит Ident-init только из preScanTypes — catch-парам туда не
попадает, inferType даст int32_t (валидация probe: гейт срабатывает раньше).

Спека: 10-async.md, bullet после if/loop-гейтов (await в catch-арме + подтекст
#446). Счётчики: 10-async 248 (+1).

## 103. #409 — stored promise forward-defined callee: pre-pass pull + E429 stored-циклы (2026-12-25)

Рана: `const p = b()` в async `a` давал E415, когда `b` объявлена НИЖЕ `a` —
порядко-зависимость (П2: TS хостит декларации). Scan-ветка stored-promise
(scan.ts:102) требует `ctx._asyncFuncs.has(callee)` в момент скана; pull был
только у await-маршрута (`_awaitInfoOf` → tryPullPendingFunc).

Ключевая находка (почему фикс НЕ «pull в scan-ветке», как предлагал issue):
pull внутри скана запускает полный emitAsyncFunc(callee), который на входе
чистит per-function реестры (`_deferredPromises.clear()` и ещё три,
async-emit.ts:104-109) и подменяет `ctx._preScanTypes` (:144 null'ит) —
посреди обхода тела это затирает регистрации earlier-stmts и типы последующих.
Сегодня всё безопасно потому, что await-маршрут тянет в `_collectAwaitStates`
на :132 — СТРОГО ДО `_scanAsyncBody` на :142, когда реестры ещё пусты.
Фикс зеркалит этот прецедент: **pre-pass pull в emitAsyncFunc до скана** —
обход тела, VarDecl с init `Call{callee: Ident}` где callee ∈ `_asyncFuncNames`
(собирается по всей программе ДО эмиссии, program.ts:695) и ещё не в
`_asyncFuncs` → tryPullPendingFunc. Pull'и терминированы: self-registration
`_asyncFuncs.set` (async-emit.ts:115) до скана + E429-пре-скан (ниже).

**E429 (новый код):** взаимные stored-циклы (`a` хранит `b()`, `b` хранит
`a()`) — program-level DFS по stored-графу сразу за E307-блоком. Само-ребра
ИСКЛЮЧЕНЫ: self-stored без await — warn-only W006 (запинено
`async/warn-async-recursion` c expected.warning; П6 — не ломать). Сообщение
честно для обеих поз: цикл с await'ами — непостроимая вложенность стейт-
структур (причина E307), без await'ов — мёртвый компонент (в TS оба вызова
стартовали бы eagerly). Готча будущего: E307-коллектор видит только
`await <Call>` — `await p` на Ident не в графе, т.е. stored-рекурсия с await
ловится E429, не E307 (осознанно).

Тесты: `10-async/promise/{forward-stored-await, forward-stored-never-awaited,
forward-await-stored-mix}` [R] + `err-stored-mutual-cycle` [E]. Mix-кейс —
регрессия на wipe-hazard (pull forward-await + stored в одном теле).
Спека: 10-async.md (Stored promises: порядок + dead + E429; E307-статус),
10-async-ownership.md §197 digest. Счётчики: 10-async 252 (+4), все фазы
зелёные, guard 28/28.

## 104. #423 — `arr.view()` без аннотации: infer в Slice/MutSlice (2026-12-25)

**Рана.** `const v = arr.view(0, 2)` без аннотации: `_inferMemberCall`
`Array_`-ветка (types/infer.ts ~:1025) не имела кейсов `view`/`viewMut` →
провал в generic fallback → ctype = elem (`int32_t`) → VarDecl эмитил
`const int32_t v = (Slice_i32){...}` — невалидный C (gcc: incompatible
types). С аннотацией `Slice<i32>` работало (slice-view кейс).

**Фикс.** Две строки в `Array_`-ветке infer (перед `slice`):
`view → \`Slice_${et}\``, `viewMut → \`MutSlice_${et}\`` — по elem ident
приёмника, зеркалит эмиссию method-dispatch.ts:529/793. Бонус:
`arr.view(1,3).length` в expression-position и slice-of-slice
(`isSliceObj`-ветка эмиссии) теперь тоже типизированы.

**Тесты:** `08-collections/arrays/{view-infer, viewmut-infer,
view-infer-expr}` [R] — все три краснели именно invalid-C декларацией.
Спека: 08-arrays.md — строка «аннотация опциональна» в примере Slice<T>.
Счётчики: 08-collections 359 (+3), все фазы зелёные, guard 34/34.

**Готч:** CLI-пробы после правки compiler-типов всё ещё красные, пока не
`pnpm build` — dist/*.js не пересобирается от typecheck.

## 105. #424 — template-интерполяция: usize-промоушен форматтера (2026-12-25)

**Рана.** Дыра класса #285 в шаблонных строках: `_templateToC`
(misc/closures.ts) выбирал ветку форматтера по `inferType` без
`_effectiveType`. `${s[0] + s.length}` (i32 + size_t → C size_t) печатался
`%d` — младшие 32 бита. Бонус той же раны: прямой `${arr.length}` (infer
и есть size_t) падал в else-ветку форматтера → тоже `%d` — веток
size_t/ptrdiff_t там просто не было.

**Фикс** (симметрично #285, только-расширяюще):
- Binary-аргументы интерполяции консультируют `_effectiveType`; при
  `size_t`/`ptrdiff_t` тип подменяется (широкая версия ломает семантику
  number-литералов #325: `3 + 4` обязан печататься f64).
- Нормализация `size_t → uint64_t`, `ptrdiff_t → int64_t` перед
  форматтером — покрывает прямой usize без Binary.

**Тест:** `14-stdlib/console/tpl-usize-promotion` [R] — обе позы в одном
кейсе (Binary-промоушен + прямой `.length`); c-compare пинит
`tsc_string_format("len=%llu", (unsigned long long)s.data[0] + s.length)`.
Готч: `new Array<i32>(3); s[0]=7` → length=1 (запись растит), expected
`len=8`, не `10`. Спека без правок (как #285 — правило ширины usize уже
документировано для console; интерполяция в 02-formatting — только
синтаксис). Счётчики: 14-stdlib 404 (+1), все фазы зелёные.

## 106. #425 — bare `export { x }`: specifier не декларирует имя (2026-12-26)

**Рана.** Парсер `export { x }` (без `from`) эмитит `ExportFrom{source:
null}` (parser.ts:602-624). Semantics в `preDeclareStmts` и `stmt()`
обрабатывал ExportFrom как import — декларировал `x` заново поверх
hoisted FuncDecl → ложный E123. Спека при этом уже документировала позу
(`export { UserService as Svc };`, 12-modules.md:37) — реализация ей
противоречила.

**Фикс** (semantics.ts, обе ветки):
- `preDeclareStmts`: ExportFrom декларирует имена только при `source !=
  null` (ре-экспорт из модуля вводит import-binding; bare specifier —
  нет).
- `stmt()`: bare specifier резолвит **оригинальное** имя (`n.name`, НЕ
  alias — готч ниже) через `isDeclaredAnywhere`/typeNames/builtins;
  неизвестное → E122 (П6: не молчать).
- AST: `ExportFrom.source: string | null` (парсер клал null в тип
  `string`).
- Codegen уже был корректен (`lookup(origName) → _exports.set`).

**Готч alias:** первая версия проверяла `importLocalName(n)` — для
`export { add as myAdd }` проверялся `myAdd` (alias, экспортное имя) →
E122 в существующем кейсе `12-modules/import/export-rename`. Резолвить
надо `n.name`.

**Тесты:** `12-modules/exports/specifier-after-decl` [R] (multi-file,
import от lib с `function foo` + `export { foo }`),
`12-modules/exports/err-specifier-unknown` [E122]. Спека: 12-modules.md
пример дополнен. Счётчики: 12-modules 35 (+2), все фазы зелёные.

## §107 — #428: остатки #289 (validate-config resolve / dep main-entry / AVR str-pool wrap)

**Три пин-кейса без изменения кода** — поведение уже было, корпуса не было:

1. `13-build/validate-config/resolve-output` [R-CLI]: dependencies
   `{"lib":"^1.0.0","mylib":"*"}` → построчный `resolved: lib@1.2.3` /
   `resolved: mylib@1.0.0` (MOCK_REGISTRY в packages/pm/src/registry.ts,
   резолв ^ → новейшая совместимая, * → latest). Книга 00.7.7 уже
   документировала вывод — закрыта дыра книга↔тесты.
2. `13-build/validate-config/err-version-conflict` [E-CLI]:
   `{"pkgA":"^1.0.0","pkgB":"^2.0.0"}` → `ConfigError: Version conflict:
   'shared-dep' required as '^1.0.0' by pkgA and '^2.0.0' by pkgB;
   incompatible (flat tree)` (config.ts resolveDeps, requiredBy-механика).
3. `13-build/install-tspkg-main-entry` [R-CLI]: entry ЗАВИСИМОСТИ из её
   манифеста — .tspkg без index.tsc, entry задаёт `main: "src/entry.tsc"`
   в tsc.package.json внутри архива; resolvePackageImport (compile.ts:162)
   чтит main (npm model, #253). Порядок: main → index.tsc → index.d.tsc →
   src/main.tsc; сломанный main — явная ошибка, не fallback.
4. `14-stdlib/console-avr/str-pool-wrap` [R-avr/simavr]: 40 конкатенаций
   >256 байт → wrap-ветка `_tsc_str_pool` (`pos + sz > SIZE → pos = 0`)
   срабатывает многократно; каждая строка `t.length == 10` сразу после
   построения → `ok= 40`. Пинит zero-init BSS позиции пула + wrap.

**Готчи:**
- W017 (transient String в ring pool) — кейс обязан строить строку и
  использовать её ВНУТРИ одной итерации; хранение concat-результата в
  переменной через цикл → W017, и содержимое реально затирается при wrap.
- [R]-кейс на avr-профиле требует expected.c (голд генерить CLI с
  `--platform avr --target avr --allocator static --async none
  --default-number i16 --emit c`); runner сам гонит avr-gcc + simavr
  (гейт skip при отсутствии тулчейна) и сравнивает UART-stdout.
- Книга 00.5.3:46 говорила «TSC_INIT() — no-op» — уточнено: no-op это
  `_tsc_init()` (TSC_NO_POSIX-ветка); при CONSOLE_UART TSC_INIT
  настраивает UART. Книга ↔ runtime.h:775 теперь согласованы.
- Порядок `resolved:` строк = порядок ключей dependencies в JSON.

Счётчики: validate-config 5 (+2), install-tspkg-группа 3 (+1),
console-avr 6 (+1), 13-build 229, 14-stdlib 405.

## §108 — #416: arc-классы (@heap + Arc-маркирование)

**Суть.** `@heap`-класс, чьё имя встретилось в сильном `Arc<...>`
(pre-scan `_arcClasses`, program.ts), глобально переключается на arc-модель:
owning-аллокаций НЕ существует, `Node` в аннотациях = хендл `Node *`
(≡ `Arc<Node>`), struct получает `_refcount/_weakcount`-префикс.
Неоднозначность #413 исчезает — второй звезды нет, E106 для arc-marked
@heap снят (для @pool и НЕ-arc-marked @heap остаётся).

**Точки правок (все гейтятся `arc-marked`: pre-scan + `_isHeap`):**
1. resolve.ts (Arc/Weak-ветка): arc-marked → `resolveType(typeArgs[0])`
   (однозвёздная форма) ДО E106-гейта isHeap/isPool.
2. new-expr.ts (начало heap-ветки): arc-путь — `tsc_arc_alloc(sizeof(X))`
   + `*tmp = X_new(args)` / classInitLiteral + `tmp->_refcount = 1`;
   E301 на static-аллокаторе, E415 ctor-аргументы без конструктора
   (зеркалит #405-ветку ниже в том же файле).
3. helpers.ts `_arrayElemIdent`: НЕ коллапсирует звезду для arc-heap →
   `Node__` (массив как `Arc<plain>[]` #405, не `Array_Node` #361).
4. helpers.ts `_isArcPtrType`: принимает arc-marked heap (reg + pre).
5. helpers.ts гейты `!_isArcPtrType` в ТРЁХ owning-ветках, стоящих ВЫШЕ
   arc-ветки: free-макрос (~487), set-макрос releaseOld (~678),
   `_ensureArrayStruct` (~397). Без гейта owning-ветка перехватывала
   arc-элемент и делала `X_free; tsc_free` по живому refcounted-блоку.
6. helpers.ts `_isHeapPtrType`: `&& !_isArcPtrType` — иначе clone массива
   уводился в #387-ветку с именем `tsc_array_clone_Node` для
   `Array_Node__` (несовместимый C). Clone arc-массива = slice-memcpy
   хендлов (как у `Arc<plain>[]` — глубокий retain-клон это лакуна).
7. vardecl.ts: новая ветка `let s[: Node] = new Node(...)` (после
   Arc-alloc-ветки) — биндит tmp как primary-слот (isArc, cleanup
   `X_free?; tsc_arc_release`); retain-ветка `let b: Node = a` —
   typeAnn имени arc-класса приравнен к `Arc` (`_annArcClass`).

**Кейсы:** `04-ownership/arc/arc-class-array` [R] (репро issue: массив
`Arc<Node>[]`, push new, describe), `arc-class-slot` [R] (retain-копия
`let b: Node = a` + push b — без retain двойной free, ловится [R]-прогоном);
`err-arc-heap-class` [E] УДАЛЁН (сценарий стал легальным) → заменён
`err-arc-pool-class` [E] (E106 за `Arc<@pool>` — покрытие E106 сохранено).

**Готчи:**
- Arc-модель включается ТОЛЬКО упоминанием `Arc<имя>` в AST: программа без
  ни одного `Arc<Node>` сохраняет owning-семантику (@heap move/E002) —
  это фича, не баг; тест-кейсы на arc-класс обязаны нести Arc-маркер.
- Порядок cleanup у слот-кейса: free массива → release b → release a
  (rc: 1→2→3→2→1→0) — голд пинит порядок.
- Попутно найден ОБЩИЙ баг (не #416-регресс, заводил отдельный issue):
  chained member call `x.get().toString()` ломается на ВСЕХ формах классов
  (plain/Arc/owning-heap/arc-heap) — результат первого вызова отбрасывается,
  `.toString()` зовётся на ресивере-объекте: `Node_get(&a);
  tsc_Node_to_string(a)` вместо `tsc_i32_to_string(Node_get(&a))`.

Спека: 04-arc-weak.md — раздел «Arc-классы (#416)» + переписаны
ограничения #413; 08-arrays-ownership.md — примечание-исключение в #361
и абзац в конце #405.

Счётчики: 04-ownership 302 (+2), всего 2992 passed / 8 skipped.

## §109 — #403: фоновые задачи `spawn(task())` (call-форма spawn)

**Суть.** `spawn(task(args));` — statement, регистрирующий фоновую
кооперативную задачу на ВСЕХ платформах (блок-форма `spawn { }` осталась
OS-потоком). Каждый spawn-сайт = статический слот в BSS (`_bg_task_N` +
`_bg_task_N_started`), eager старт в точке spawn, busy-сайт сериализуется
suspend'ом caller'а, задача переживает спавнера, процесс не выходит пока
жива хоть одна задача. v1-гейты (все E415): внутри async, callee — Ident
async-функции, `Promise<void>`, без throws, без Ref/Mut-параметров.

**Ключевой готча сессии: statement-форма парсинга.** `parseSpawn()` (вызов
из statement-диспетчера parser.ts:457) возвращает Spawn как **голый Stmt** —
БЕЗ ExprStmt-обёртки (ExprStmt-путь — это expression-грамматика `spawn { }`
в parser.ts:1899). Первая реализация матчила `s.kind === 'ExprStmt' &&
s.expr.kind === 'Spawn'` — ветка молча не срабатывала, стейтмент проваливался
в `_emitAsyncRegStmt` → sync stmt() → control-flow `case 'Spawn'` → ложный
E415 «only inside async» ВНУТРИ async main. Все новые ветки матчат
`s.kind === 'Spawn' && s.call`: async-stmt.ts (эмиссия сайта), scan.ts
`_livenessScan` (touch аргументов — иначе `i` из `spawn(job(i))` не
промоутится в frame), async-emit.ts `_pullStoredCallees` (forward-pull callee
по паттерну #409 — ленивый pull в момент эмиссии чистил бы registries
mid-walk).

**Механика эмиссии сайта** (`_emitSpawnCallSite`, async-stmt.ts): resume-point
ДО busy-check (join-await паттерн: `self->_state = K; case K:
if (started && !done) return;`), затем `slot = (stateType){0}` +
`copyAwaitArgs(..., slotExpr)` (новый параметр — слот вместо `self->_await_N`)
+ `started = true`. Слоты и `_bgTasks[]` пишутся в `ctx.topLevel` при обходе
тела спавнера — к assemble-времени список полон.

**Драйвер main** (codegen.ts assemble): bgAlive/bgPolls-хелперы расширяют
(а) цикл `@static`-задач, (б) async main: libuv+bg → idle-cb в
`lateLines` (`_main_sm` становится static global — cb обязан её видеть;
lateLines пушатся ДО `_pushSection(this._output.lateLines, parts)`, дописывать
после уже поздно), cooperative+bg → inline `while (!main._done || bgAlive)`.
Без bg — прежнее TSC_RUN_ASYNC/while.

**Кейсы** (`10-async/spawn-task/`): basic [R] (before/after/job 7 — драйвер
ждет задачу), outlives-frame [R] (caller завершён, задача доживает),
respawn-loop [R] (сериализация: job 0, job 1, main done, job 2), 4 × [E]
(sync callee / throws / nonvoid `Promise<i32>` / вне async).

**Прочее:**
- Nonvoid-диагностика печатает TS-имя: `AsyncFuncInfo.resultTSName`
  (tsNameOf из returnType при регистрации в async-emit.ts) — resultCType
  дал бы `Promise<int32_t>`.
- Живые пробы gcc на Windows: голый gcc из Git Bash падает exit 1 с ПУСТЫМ
  выводом (MSYS2 cc1-окружение) — компилировать через
  `C:/msys64/usr/bin/bash -lc 'gcc … -I<runtime> -lpthread -lm -lws2_32'`.

Спека: 10-async.md — раздел «Фоновые задачи — spawn(task()) (#403)» после
«Модели параллельности» (семантика + C-output); INDEX — сводка 10-async
(счётчик 260).

Счётчики: 10-async 260 кейсов (259 passed + 1 skipped), spawn-task 7;
регресс 11-concurrency 52, book 6; всего 2999 passed / 8 skipped.

## §110 — #402: арена в модульной системе (кросс-модульный C-алиас)

**Суть.** Арена — обычный module-level value: модуль-владелец объявляет и
экспортирует `const frame = Arena.new(N)`, импортёры видят ТУ ЖЕ арену
(renamed static global по ссылке, не копию — консистентно с module-level
`let` shared-mutable-global). Класс `@arena(name)` может жить в другом
модуле, чем арена; `reset()` — у владельца (напрямую или через экспор-
тированную обёртку). Время жизни не проверяется (чекер об аренах не
знает): reset раньше смерти объектов — UB, ответственность программиста.
Отдельная форма `declare arena` отвергнута (YAGNI).

**Баг.** Модульная система переименовывает promoted static globals в
`<prefix>_<name>` и разрешает TS-имя → C-имя через `sym._cAlias` — это
механизм Ident-эмиссии (`expr/dispatch.ts:82`: `if (sym?._cAlias) return
sym._cAlias`). Арена строила C-форму вручную из TS-имени в ТРЁХ местах,
минуя `_cAlias`: арена-ветка new-сайта (`new-expr.ts`: `&${arenaName}` /
голое имя для `Arena *`) и обе ветки member-call `reset()/used()`
(`builtin.ts`: `objC = callee.object.name`). Кросс-модульно это давало
невалидный C: глобал объявлен как `arenas_frame`, а все вызовы — `&frame`
(undeclared identifier), и у владельца, и у импортёра. Фикс: все три места
читают `sym._cAlias ?? tsName`. Без префикса (однофайловый /
`Mut<Arena>`-параметр) fallback — прежнее поведение.

**Готча CLI-кэша:** `compile.ts` ключует artifact-cache по
`_cacheKey(src, modulePrefix, depCacheKeys)` — ВЕРСИЯ КОМПИЛЯТОРА в ключ
не входит. После правки кодегена зонд молча вернул старый C для
зависимости (`cache-hit-identical`) — main-файл пересобрался, а модуль
вышел из кэша со старым багом. При пробах после правок компилятора —
всегда `--no-cache`.

**Механика rename (для будущих правок):** top-level VarDecl в dispatch.ts
мутирует `node.name = prefix + orig` → visitStmt эмитит/дефайнит символ
под C-именем → затем (`dispatch.ts:457-465`) `_sym._cAlias = cName` +
`define(origName, _sym)`. Порядок фаз program.ts: Phase A.0 обходит
funcRef-VarDecl'ы ДО функций (поэтому у resetFrame алиас уже стоит),
Phase B — остальное в source order. Импортёры получают entry с `_cAlias`
напрямую из `moduleExports` (`codegen.ts` define(localName, entry)).

Проверки (без кейсов — по решению владельца): рантайм-зонд 2 модулей
(30/20/0 — alloc у импортёра, reset у владельца, used до/после);
однофайловый module-level и control value-импорт не задеты; прогоны
14-stdlib/arena 15, drop-matrix 23, alloc-universal 12,
13-build/alignment 16.

Спека: 12-modules.md — «Арена в модулях (#402)» (пример + правила);
07-classes-ownership.md — строка таблицы new-сайта + абзац модульности;
14-stdlib.md — пункт в семантике Arena; INDEX — сводки 12 и таблица
раздела.

## §111 — #400: Book 15.13 «Источники аллокации» (безтестовый режим)

Первая глава Блока 15 (прыжок из #399 stage 4; остальной блок не написан —
ссылки 15.1–15.12 по TOC-номерам). 7 тем: two-axes (представление ×
источник, «деструктор — всегда, память — по стратегии»), heap, pool,
arena (+модули #402), @alloc universal (E412-таблица), death-points
(матрица: heap/arena RHS-first vs pool drop-old-first), when-to-use-which
(дерево выбора + TS/C/Rust).

Режим: БЕЗ corpus-тестов и БЕЗ собственных компиляций (директива
владельца) — все typescript/C-блоки взяты дословно из зелёных
корпус-тестов (drop-matrix heap-explicit-drop/pool-drop-destructor,
arena class-flagship, alloc-universal) и спеки; analysis фиксирует
источник каждого блока, 0 расхождений. Маркеры `Spec status: verified`
на spec-файлах и book-кейсы — отложены (обычный режим книги вернёт их).

Учёт: TOC (15.13 после 15.12), GLOSSARY (+Arena, Allocation source,
Bump-аллокация, Pool), LOG (Блок 15 открыт).

## §112 — #419: pm lock всегда полное дерево (npm-паритет)

Баг: bare `install --production` вырезал devDep-записи из lock
(prune-ветка по prod-only deps map), bare `update` их молча возвращал
(deps map всегда полная) — flip-flop прод-состояния между командами.

Решение (npm-verified, docs package-lock.json / npm update): lock у npm
всегда описывает полное дерево (dev entries с `dev: true`), omit-режим
влияет на установку, не на lock; `npm update` all-or-nothing. Отвергнут
`update --production` — увековечил бы lock-churn модель (класс
npm/cli#20906), от которого npm ушёл.

Реализация: `syncFromManifest(production)` и bare-цикл `runUpdateCommand`
заменены одной `syncLockWithManifest(cmd)` (cli/commands/package.ts) —
deps всегда dependencies+devDependencies, prune только по манифесту;
возвращает {installed, updated, removed}, команды форматируют свой вывод
(«N installed, M updated, K removed» / «Updated N packages»). Named-ветки
не тронуты. `--production` остаётся принятым флагом (COMMAND_FLAGS в
args.ts), наблюдаемого эффекта сегодня нет (материализации registry-deps
нет) — задокументировано в спеке. Сообщения #417/#426 сохранены (глагол
skip-ноты параметризован: install 'skipped' / update 'left as-is').

Готча: существующие пины баг-поведения пришлось перепиновать —
corpus `13-build/install/production-flag` (devtool→mylib: devtool нет в
MOCK_REGISTRY, старый тест проходил только из-за вырезания) и spec-тест
`cli.test.ts` «bare install --production» (pkgB в lock вместо undefined).
«Без тестов» = без НОВЫХ кейсов; пины бага обновлять обязательно.

Проверки: зонд .tsclang-tmp/probe419 (install --production → lock с
lib+mylib, update → «Already up to date», lock байт-в-байт); 13-build
228 passed / 4 skipped; cli spec suite 177/0/2; typecheck чистый.
Спека: 13-build.md — инвариант после таблицы install/update/remove,
флаг --production, раздел devDependencies «Lock (#419)».

## §113 — #459: цепочки методов — приёмник = результат, не корень

Баг: `a.get().toString()` на любой форме класса (plain/@heap/Arc/arc-marked)
эмитил `Node_get(&a);` (результат выброшен) + `tsc_Node_to_string(a)`
(toString на объекте-корне); для @heap/Arc — implicit declaration C-ошибка.

Причина: method-dispatch.ts chain-цикл (baseObject.kind === 'Call' с Member
callee) решает hasNextMethod — создавать ли temp `_chain_N` для промежуточного
результата. Проверка знала классы/интерфейсы/Array_/String, но НЕ примитивы:
classes.get('int32_t') = undefined → false → внутренний вызов эмитился
стейтментом-в-пустоту, ресивером оставался корневой Ident.

Фикс: hasNextMethod += `_scalarHasBuiltin` — toString на любом не-void
не-контейнерном скаляре (зеркалит предикат ветки `prop === 'toString'` в том
же файле) и toFixed/toPrecision на double/float. Классы/enum-имена в клаузу
НЕ входят: их toString идёт другими путями (enum — conversion.ts, имена
хелперов без tsc_-префикса) — включение дало бы неверный C.

Готча: chained enum toString (`getEnum().toString()`) остаётся сломан тем же
образом (statement + корень) — смежный преконструированный пробел, вне скоупа
#459 (класс-результаты работают, enum — нет); кандидат в issue.

Готча: temp получает ctype от inferType линка = C-тип ('int32_t', 'double') —
ветка toString ресолвит через lookup(temp).ctype + cTypeToIdent, всё сходится;
usize/u8..u32 идут через _tsAlias-каст (как у arr.length.toString()).

Проверки (без кейсов — решение владельца): зонды .tsclang-tmp/probe459 —
plain (0), Arc<P> (7), c.getF().toFixed(1) (1.5), все gcc-скомпилированы и
исполнены; регресс цепочек: 03-types/utility-types 37, 08-collections/strings
50, /arrays 239, 10-async/promise-guard 13 + eager-await 10, 07-classes/
methods 22 + classes 52 + interfaces 9 + inheritance 10, 04-ownership/
ownership 190 — все зелёные; typecheck чистый.
Спека: 03-type-conversion.md — приёмник toString/toFixed = результат
выражения слева (#459).

## §114 — #460: enum toString на value-приёмниках (таблицы, не tsc_-хелпер)

Баг (из §113-готчи, расширился при разведке): enum toString правильно эмитился
ТОЛЬКО для член-формы `Dir.North.toString()` (conversion.ts:16-27 → `Dir_names/
Dir_strings/Dir_toString`, возврат `const char *`). Все value-приёмники падали
в generic-ветку toString (method-dispatch.ts `prop === 'toString'`), которая
эмитит `tsc_<X>_to_string(x)` — для enum такой функции нет → implicit
declaration. Затронуто 8 форм: `d.toString()`, `getDir().toString()`,
`obj.getDir().toString()` (chain-predicate не знал enums), `String(d)`,
`"d=" + d`, `"x" + Dir.North.toString()` (garbage `tsc_const_char___to_string`
— член-форма в concat!), `` `${d.toString()}` `` (`%d` + char* = UB),
`` `${d}` `` (число вместо имени — TS-parity). Спека 03-enum обещала
`d.toString()` (примеры с for-of/fromValue) — реализация не выполняла.

Ядро фикса: `_enumToStringExpr(ctx, typeName, valueC): string | null` в
conversion.ts — value-зеркало член-формы (isStringEnum → `_strings[(int)x]`,
needsToString → `_toString(x)`, иначе `_names[(int)x]`, `ec = _cname ?? tsName`,
const enum → E416). Потребители: ветка toString в method-dispatch (до
скалярного пути), `_enumResultHasBuiltin` в chain-predicate, String()-ctor
(STR_LIT_RUNTIME-обёртка), конкатенации operators.ts (Binary левый/правый +
_stringConcatChain: enum → `STR_LIT_RUNTIME(<таблица>)`; `'const char *'` →
`STR_LIT_RUNTIME(c)` без temp), template-части closures.ts (`const char *` →
`%s`+c; enum → `%s`+helper до catch-all `%d`).

Ключевая согласованность типов: enum toString = `const char *` (rodata-view,
release = no-op при `_refcount==NULL, capacity==0`). Поэтому: infer.ts —
toString на enum-приёмнике → `'const char *'` (Ident-ветка + generic-ветка,
паритет с член-формой); isStringExpr — Ident `'const char *'` и Call с
`'const char *'` теперь строковые (concat/eq/console-роутинг);
_derefStringPtr заворачивает `'const char *'` в STR_LIT_RUNTIME для
by-value String-API (tsc_string_eq/concat); infer Binary `+` — операнд
`'const char *'` → 'String' (ОБЕ копии проверки: inferType и _effectiveType
— рассинхрон даёт misroute в console.log, поймано зондом `d.toString()+1`).

Готча: `'const char *'` — полноценный строковый тип в инференсе, но НЕ
владелец: любые новые String-consumer-пути обязаны либо брать char* напрямую
(out_str, %s), либо оборачивать STR_LIT_RUNTIME — голая передача в
tsc_string_eq/concat = невалидный C.

Готча: `${enum}` теперь печатает ИМЯ (раньше — число через catch-all `%d`);
пинов в корпусе не было (проверено grep), TS-parity П2.

Проверки (без кейсов — режим владельца): зонды .tsclang-tmp/probe459b —
16 форм gcc+run (значения/eq/конкатенации/template, string-enum `blue`,
needsToString `B`, `West|South`, `West1`), E416 на const enum × 2 (переменная
+ chained); регресс: 03-types 601, 02-syntax 161, 08-collections strings 50 +
arrays 239, 07-classes/methods 22, 06-functions 140, 14-stdlib/template-avr 2,
03-types/utility-types 37 — зелёные; typecheck чистый. Существующие пины enum
toString (только член-форма) не изменились.
Спека: 03-enum.md — приёмник toString = любое значение enum; строковые
контексты (template/concat/String()) дают имя (#460).

## §115 — #462: дедуп opt_T-typedef в addTop (анонимные теги конфликтуют)

Всплыло в #461-зонде: два объявления opt одного типа в одном скоупе
(`let od?: Dir; let od2: Dir | null = ...`) дают ДВА одинаковых
`typedef struct { bool has_value; Dir value; } opt_Dir;` → gcc
«conflicting types». Причина: каждый анонимный struct-decl — НОВЫЙ тип,
повтор typedef illegal в C11 (6.7/3 разрешает redefine только идентичного
типа; именованные теги были бы ок). addTop пушит typedef-строки без дедупа
(addFwd — с дедупом), а opt_-typedef эмитят 9 сайтов без общего гейта:
resolve.ts:198/298/317/371, concurrency.ts:200, stdlib.ts:113,
conversion.ts:66, emit-helpers.ts:44, helpers.ts:765/789 — любые два
declaration-пути одного opt-типа (сахар `?:` + явный `T | null`, поле +
переменная) дублируют.

Фикс центральный, без правки 9 сайтов: output-buffer.ts addTop — строки
`typedef struct { bool has_value;` схлопываются по полному совпадению.
Живых пинов нет (grep: единственный expected.c с двумя opt_-typedef —
chain-field-i32, типы РАЗНЫЕ, легально). Готча: именованные теги и прочие
typedef НЕ дедупятся (их повтор легален C11) — паттерн узкий
намеренно; новый сайт эмиссии анонимного struct-typedef должен либо
использовать opt_-префикс, либо дедупиться сам.

## §116 — #461: console.log(enum) — string-enum значение, null «null»

Вариант (a) (согласован): string-enum печатает СТРОЧНОЕ значение члена
(`blue`), numeric enum — число (Node печатает число; C-значение = TS-число,
НЕ внутренний id — таблица `_strings` не нужна), opt-null печатает `"null"`
вместо утечки сентинела `-1` (консистентно с opt_String/opt_ref). const
string enum → E416 «no runtime table» (паритет toString #460); const
numeric enum → число без таблиц.

Реализация: `_stringEnumValue(typeName, valueC)` в console.ts — локальный
helper (возвращает `Ec_strings[(int)(v)]` или null для не-string; E416 на
const). Три сайта: прямой enum-аргумент (str vs i32), opt_-коробка
(тернарник `has_value ? <print> : str("null")` — прецедент isOptArrayIndex:
оба плеча void-вызовы, валидный C; Call-приёмник hoist-ится в `_v_N` tmp —
коробка читается дважды), deref-ветка (string enum за Ref/Arc/T* → таблица,
numeric проваливается в #380 width-роутинг).

Перепи́нены (пины бага): optional/enum-nullable-init (out `-1`→`null`, C —
тернарник), enum/numeric-from-value (C-форма — found-случай печатает `2`
как раньше). Зонды probe461: 14 форм gcc+run (числа/строки/opt/null/пара
аргументов/прямой fromValue-hoist/Ref-deref из массива), E416 ×1. Регресс:
03-types 601, 08-collections 359 — зелёные; typecheck чистый.
Спека: 14-stdlib таблица форматирования (enum/null строки) + 03-enum секция
«Печать enum в console».

## §117 — #335: console.log композитов (array/object) — Node-паритет печатью

Было: массив/класс/интерфейс/Arc/Weak/T* → E416 «нет печатной формы»
(выводите поля вручную). Node печатает композиты — теперь и мы.

Формат (байт-в-байт Node, однострочный): `[ 1, 2, 3 ]` (пробел после `[`,
`" ]"` при length>0; пустой `[]`), `{ a: 1, b: true }`, именованный класс
`Point { x: 0, y: 0 }` (имя из TS-типа), пустой класс `Empty {}` (closeLit
только при fields>0, иначе имя+`{}` одним литералом). Строки ВНУТРИ
композита — `'x'` (три statement'а: ch('\'') + string + ch('\'')), корневые
— без кавычек как раньше. Уровни 0..2 печатаются, level>=3 →
`[Object]`/`[Array]` (память не читается — циклы безопасны by construction).
Указатели (Arc/Weak/T*/nullable X*): `if (p) { разворот } else { null }`.
opt_-поля → значение|`null`, optional interface props → has_x|`undefined`.
Node-обрезка 100 элементов НЕ воспроизводится (задокументировано).

Механика (console.ts): pieces-модель расширена — композитные statements
эмитятся в `lines` МЕЖДУ piece-вызовами: `consumeSpace()` →
`flushPieces()` (флашит накопленные pieces в lines) → эмиссия → финальный
`'\n'` остаётся expression-возвратом. `_emitComposite(cexpr, ct, level,
viaPtr, ip)`: dot = `.`/`->` по viaPtr; массив → str(`[ `|`[`) + runtime
for-цикл `size_t _p_iN < len` с `if (i>0) str(", ")` + `_emitValuePrint` на
элемент + str(`" ]"`|`]`); struct → поля из ctx.classes / interfaces
(только PropSig — методные → E416), ctype поля из `ctx._fieldTypeCType`.
`_emitValuePrint(cexpr, ct, level, ip)` — рекурсивный роутер листа:
String/const char* → quoted; enum → _stringEnumValue/i32; скаляры →
`_scalarLeafCall` (ВСЕ ветки processArg — включая `int32_t`, его забыть =
E416 «cannot print 'i32' inside» на первом же объекте); opt_ → тернарник
has_value; указатели → if/dsc; printable-композит → _emitComposite(level+1);
fallback → E416.

Готчи: (1) C-литералы в TS-темплейтах — `${cond ? " }" : "}"}` вставляет
ЗНАЧЕНИЕ без кавычек → gcc error; собирать openLit/closeLit как
TS-строки, уже содержащие кавычки. (2) Hoist: `_isPureRead` (Ident/Literal/
Member-цеп/Index-с-литералом) читается многократно без temp; остальное
(Call/New/…) → `${ct} _p_N` — Call, возвращающий Array_ (owning rvalue),
обязан `tsc_array_free_${elemIdent}(&_p_N)` после печати. (3) Элементы
массивов через указатель: `p->data[i]`, `p->length`. (4) E416 остаётся:
методные интерфейсы (vtable за указателем), DU, Map/Set (boxing void*),
Slice/Buffer, tuple, неизвестные interior-типы.

Кейсы: 13 новых [R] print-* в 14-stdlib/console (массив/объект/класс/enum/
nullable/nested/deep/mixed-args) + перепин err-print-composite →
04-ownership/arc/print-arc (`Data { x: 0 }`); err-log-array/object удалены
(суть в print-*). Зонды probe335/probe335b: 14 форм + доп (null Arc,
Box-элементы, concat-hoist+free, глубина 3, `[ 'blue' ]`) — gcc+run
Node-паритет. Регресс: 14-stdlib 416+3s, 04-ownership 302, 03-types 601,
08-collections 359, 07-classes 105, 02-syntax 161 — зелёные.
Спека: 14-stdlib таблица (строки array/object/указатели/E416-остатки +
абзац формата), 04-invariants arc-reject уточнён.

Попутные кандидаты в issues (из зондов, НЕ фиксились): (1) инлайн-литерал
массива в concat выводится как Array_f64 при Array_i32-приёмнике — ошибка
типов; (2) nullable-поле на non-heap класс → Box_free fwd-declared, но
не определён (у Box нет nullable-полей) — линк-ошибка.

## §118 — #342: структурные C-снапшоты file-mode (aspects, канонизация темпов)

Контракт §3.9 требовал: file-режим `toMatchC()` хранит СТРУКТУРУ, а не полный
текст C. Реализация — `extractCStructure(c)` в test-engine/compilers/utils.ts:
units (топ-левел, СОРТИРОВАННЫЕ — include:/typedef:/static:/proto:/func:/
global:/hash:), decls (внутри функций, по порядку), calls (имена по порядку
с повторами). Матчер engine.ts matchCSnapshot: запись `{ key, aspects,
structure }` (по умолчанию aspects=units+decls+calls); `{ aspects: ["full"] }`
— легаси `{ key, aspects: ["full"], c }` (темп-чувствителен, для сьютов о
самом кодогене); аспекты записанные ≠ аспекты вызываемые → ошибка (не тихий
пропуск); CI-гейт и TSC_SNAPSHOT_UPDATE=1 как раньше. Сигнатура:
`toMatchC(expected?: string | { aspects?: CAspect[] })`; inline-режим
(`toMatchC("...")`) не менялся.

Канонизация темпов: canonTempName — `/^_/ && /\d/` → цифры в `#`
(`_d_1`→`_d_#`, `_anon_0`→тип `_anon_#`). Применяется к type И name деклараций
+ именам typedef-юнитов; calls-имена НЕ канонизируются (это API-имена runtime).
Документированный corner: юзерский `_x1` канонизируется ложно (контракт:
«юзерские имена не попадают в эту форму» — наши тесты их не используют).

Экстрактор — толерантный сканер над регулярным кодогеном, НЕ C-парсер:
stripLiterals (строки/чары) → splitTopLevel (brace-depth; сегмент закрывается
на depth 0 при `;`/`}`/`#`) → построчные DECL_RE/scanCalls внутри тел функций.
Готчи: (1) `#include` классифицируется по RAW-тексту — имя файла внутри
литерала, который bare уже вырезал; (2) `Data *d` — звёзды ДО имени,
DECL_RE требует `\s+(\*+)?\s*`; (3) единственный юзер file-mode в
cases-engine — ноль, формат хранилища менялся без миграции; (4) decls ХРАНЯТ
пары "type name" — тест «не полный текст» должен проверять отсутствие тела
(`return 0;`), а не отсутствие decl-строки.

Самотесты: c-structure.test.ts (10 — экстрактор), snapshot.test.ts (16 —
матчер, П5: писались падающими до реализации). Полный `pnpm test:engine:lib`
315 passed/0 failed. README движка (toMatchC-секция) + CONTRACT §3.9
дописаны API-фактом. Спека языка НЕ трогалась — это инструмент.

## §119 — #339: печать i64/u64 на bits<32 (снятие E201-гейта ширины)

Разведка вскрыла: runtime УЖЕ готов — `tsc_out_i64/u64` (`runtime.h` :4534) идут
через `_tsc_fmt_i64/_u64` (ручная конверсия повторным делением на 10, без printf
%ll; появились в #380-эпике), `${}`-интерполяция i64 на embedded давно через
`tsc_i64_to_string` (closures.ts _templateToC). Запрет жил ТОЛЬКО в кодогене:
6 гейтов console.ts `no-i64-print || bits < 32` → E201 (прямой аргумент ×2,
_scalarLeafCall ×2 — композитные interior, deref, opt-box). Фикс: убрать
`bits < 32` из всех шести; E201 остаётся strict-only. Правило no-i64-print было
НЕ документировано в спеке — добавлена строка в 13-strict-mode Quick reference.

Кейсы [R avr] (avr-gcc+simavr в WSL): console-avr/log-i64 — свидетели
невыразимые в f64 (2^53+1, UINT64_MAX, INT64_MIN) — печать исполняется на
железо-симе; log-i64-composite — leaf-путь (i64-поле объекта, #335-развёртка).
Готч эмиссии: INT64_MIN печатается как `(-9223372036854775807LL - 1)` —
компилятор обходит gcc «integer constant so large that it is unsigned».
Готч рабочей среды: tests/runner.ts импортирует компилятор из dist — после
правок `pnpm build`, иначе гоняется старый кодоген.
Регрессии зелёные: console-avr 8, no-i64-print 3 (strict-путь жив), console
51, 02-syntax/let 38. Спека: 14-stdlib (i64/u64 на любой разрядности),
13-strict-mode (строка правила), 13-platform-capabilities (bits-описание без
printf-легаси).

## §120 — #337: staged env release в конце statement (post-stmt flush)

Контракт: staged env колбэк-адаптеров (`_tsc_cb_env_N` — env, поднятый в
глобал ради by-ref мутации fn-локала) release'ится **в конце statement, в
котором создан**, через `_pushPostStmtCleanup`/`_flushPostStmtCleanups`
(codegen.ts :1602) — та же очередь, что у IIFE/spawn. Основание: все 4 семьи
потребителей `_extractCallbackFn` (array-методы, promise then/catch/finally,
map.forEach, groupBy через call-dispatch:859) завершают колбэк внутри
statement; desktop-таймеры — sync-stub (файрится в том же statement).

Готч отступов (пичкает будущие пины): `emitFuncBody` (func.ts :499) эмитит
тело с depth 0, строки несут relative-indent, а сборка (func.ts :474
`ctx.addTop('    ' + l)`) добавляет константный +4 КАЖДОЙ строке. Поэтому
release-пуш запекает отступ на пуше: `${' '.repeat(ctx.indent * depth)}…` —
прецедент call-dispatch.ts :362 (spawn release). Топ-уровень 4 пр., depth-1 → 8.

6 правок кодогена: release-пуши в method-dispatch (после staged-присваивания),
conversion.ts setTimeout/setInterval, call-dispatch IIFE (там был ещё
отсутствующий `;` — нескомпилируемый C); удалён сломанный freeVars-static
путь setInterval (эмитил `._name = hits` с bare C-имёнами — «'hits'
undeclared», а где имена резолвились — мутировал COPY, не оригинал; fn-local
captures теперь идут через staged env, как setTimeout); арность адаптера из
arrow при незаданном хинте (promise finally: zero-param arrow →
`_adapter(void)`, хинт forEach-фоллбэк `void *_elem` давал
`_closure_1_fn(env, _elem)` против 1-аргументной fn — gcc too many arguments).

Пивот от плана в issue: счётчик `_tsc_live_envs` УБРАН, не добавлен —
scope-local env рождаются через tsc_malloc без инкремента, а умирают через
общий dealloc с декрементом → дрейф в минус. Свидетель утечек — существующий
`tsc_debug_live_heap()` (native-принты before/after/end; зелёный баланс
1/1/0). Staged-сайты сохраняют `ctx._envAlloc()` — унификация с
`tsc_env_alloc` остаётся tech-debt. NULL-out глобала отклонён (прецедент
отсутствует). Попутный accounting-фикс runtime.h: desktop `tsc_env_dealloc`
теперь через `tsc_free` — блоки рождались через считающий tsc_malloc, а
освождались plain free() (баланс никогда не декрементировался).

Кейсы: 8 новых env-release/* (10-async 259→267), 5 array-пинов 08-collections
+ finally + interval регенерированы (C сменился — дельта ровно release-строка).
Отдельные bug-issues из разведки: chained-receiver
`Promise.resolve(5).then(f).then(g)` — мусорный C; IIFE sigArgs — двойной
инференс (`(int32_t (*)(void *, double))` для i32-литерала — UB-cast).
Спека: 06-functions/06-closures.md (§6.1, §11, §9), INDEX счётчик.
Tech-debt: реальные асинхронные таймеры (libuv loop) сменят контракт на
ownership transfer рантайму.

## §121 — #336: стек-фаст-пат non-escaping staged env (env без malloc)

Продолжение #337: если тело staged-колбэка **не содержит вложенных замыканий**,
env не обязан жить на heap — malloc-трио (alloc + init + глобал) заменяется на
struct local: `_closure_1_env _cb_env_1 = (_closure_1_env){envInit};` + канал
`_tsc_cb_env_1 = &_cb_env_1;` + post-stmt `_closure_1_destroy(&_cb_env_1);`
(destroy снимает String-поля/`_outer`-цепочку, БЕЗ refcount-decrement и
dealloc). Retain-строки на сайте остаются — destroy их балансирует.

Критерий — AST-guard `_subtreeHasClosure` (emit-helpers, generic-walk без
kind-полей): любой вложенный Arrow/FuncExpr/FuncDecl в поддереве колбэка
disqualified — вложенное замыкание хойстит свой env, чей `_outer` цепляется
через staged env → тот обязан пережить statement. Guard консервативен по
построению: false positive = лишь heap-путь, false negative = UAF. Сайты: 4
(все staged): method-dispatch `_extractCallbackFn`, conversion
setTimeout/setInterval, call-dispatch IIFE. НЕ тронуты: vardecl-колбэки
(binding переживает statement), `tsc_closure`-параметры, generic expr-ламбды,
guarded-тела.

Свидетель: `tsc_debug_total_allocs()` — lifetime-счётчик всех tsc_malloc
(runtime.h; новый debug-API, рядом с live_heap). Инвариант фаст-пата:
a1 == a0 (ноль аллокаций через statement); heap-путь даёт +1.

**#467 (починен здесь, не отдельным коммитом):** IIFE-сайт эммитил preLines,
но НЕ retainLines → destroy делал несбалансированный `tsc_env_release(_outer)`
→ блок-env умирал внутри statement (UAF доказан live-свидетелем: a1=0 вместо
a0). Фикс: retainLines на сайте безусловно (без захватов — no-op). Пин
stack-env-iife-guard дважды замковый: guard → heap И retain-строка в C.

Готчи разведки: **#466** — top-level `const fns: (() => i32)[] = []` промоутится
в `static const Array_tsc_closure` (.rodata) → push segfault;
`_isInteriorMutableCollection` не ловит closure-типизированный массив (обычный
`const Array<i32>` подавляется) — обход в тестах `let`, баг открыт. **#464** —
IIFE с литеральным аргументом: двойной инференс (`(int32_t (*)(void *, double))`
для i32-литерала) → мусорный аргумент; обход — типизированная локаль
`const five: i32 = 5`. Готч пинов: длинные макро-строки переносить только
механически (`cp` свежесгенерированного C) — ручная транскрипция дала опечатку
`_i_]` → c-compare падал на «идентичной» строке.

Кейсы: 7 stack-env-* (06-functions 140→147: 5 целевых + iife-guard +
guard-escape/vardecl-lock замки). Реген-волна: 19 staged-пинов найдено,
перевернулись ровно 13 (5 массивных + 8 env-release), дельты аудированы.
Спека: 06-closures §6.1/§11 (подраздел «Стек-фаст-пат»)/§9, INDEX 2747→2754.
Tech-debt: при реальной асинхронности таймеров таймер-сайты ОБЯЗАНЫ покинуть
критерий фаст-пата (guard AST-ный, контракт #337 он не видит).

## §122 — #340: DMA-контроллер в std/hal (configure/start/busy)

Первый hal-namespace, добавленный ПОСЛЕ исходной волны GPIO/I2C/SPI/UART.
Механика трёхточечная, зеркалит существующие: (1) диспетчер — ветка
`_halClass === 'DMA'` в `_dispatchStdHal` (codegen/calls/stdlib.ts, после
UART): `DMA.configure(buf, len)` → `tsc_dma_configure(<exprC>.data, <lenC>)`
— member-access `.data` валиден в C для ЛЮБОГО Array_u8-выражения (переменная,
результат вызова, compound literal), поэтому БЕЗ Ident-ограничения (П2);
отсутствие аргументов → E418 (не сломанный `_data`-фоллбэк). `DMA.start()`
→ `tsc_dma_start()`, `DMA.busy()` → `tsc_dma_busy()` + `_lastHalRead =
'bool'`. (2) тип возврата — hardcoded в codegen/types/infer.ts hal-блоке:
`DMA.busy → 'bool'`. (3) runtime — ОБЩАЯ секция после `#endif` в std/hal.h
(обе ветки `__AVR__`/desktop): честный instant-completion stub —
`tsc_dma_busy()` = false сразу после start. Это НЕ mock-обман: ATmega328P
физически без DMA-периферии, «завершение на месте» — корректная семантика
для всех профилей; профиль с реальным контроллером (ARM DMAC, ESP32 GDMA)
подставит регистровую ветку. Событие завершения драйвится каноническим
ISR→Channel (#330), НЕ колбэком из API (реентерабельность — см. Паттерн 3
10-async.md). E300-гейт inherited: import `std/hal` вне static-аллокатора
падает на import-стадии — err-кейс (`err-dma-desktop`, bare `DMA.start()`
на desktop) зелёный замок с первого прогона.

Готчи: **красный режим для нового hal-namespace** — TS-компилятор молча
пропускает неизвестный namespace-вызов вербатимно в C (`DMA.start();` →
c-compare/gcc-red, НЕ E-кейс), поэтому красный = c-compare. **Тип называется
`boolean`, не `bool`** (E106) — `Channel<boolean>` валиден, `Channel<bool>`
каскадит E127. **Top-level `let`-массив** эмитится в main-пролог и
ОСВОБОЖДАЕТСЯ до `_tsc_main()` — DMA-буферы объявлять внутри main (каналы —
top-level `const`, static BSS — ок). **Фильтр раннера — подстрока пути**:
`hal/dma` НЕ матчит `err-dma-desktop` — прогонять отдельным фильтром.
find-подсчёт кейсов ≠ счёт раннера (мультиварианты 13-build считают >1,
часть папок не от runner.ts) — сверять только прогоном; 14-stdlib
факт-сверка: 422 (393 + 26 догон #335/#337/#339/#342 + 3 DMA).

Попутные баги (#468, #469 — зарегистрированы, не чинены в #340 — прецедент
#465/#466): (а) `I2C.write(addr, data)` с не-Ident data-аргументом эмитит
`'_data'` undeclared (stdlib.ts:153 — фоллбэк до dispatча массивов); DMA
сознательно обошёл идиому гардом E418. (б) unknown hal-namespace
метод/член (`DMA.stop()` и т.п.) молча проходит в C вербатимно → C-compile
error вместо TSClang-диагностики (нужен E-гейт на нераспознанный
member).

Кейсы: 3 (hal/dma-busy-flow [R] avr — busy-полл; hal/dma-bulk-pattern [F]
avr — ISR→Channel паттерн; err-dma-desktop [E] E300). Спека:
14-stdlib-hal.md (таблица функций +3, DMA-блок, AVR-mapping namespace,
тесты +3), 10-async.md Паттерн 3 переписан на реальный API (снято «не
реализовано»), INDEX 2754→2783 (14-stdlib 393→422 с догоном +26).

## §123 — #338: неблокирующее мультиплексирование std/net (select wait-set, accept-форма, драйверный хук)

**Контракт эмиссии await (эмпирически, grep сгенерированного C + git show):**
кодоген эмиссирует `initFn(rawArgs..., args...)`, но poll ВСЕГДА
**1-аргументный** `pollFn(&await)` — awaitable обязан быть самодостаточным
(сокет/данные/буфер/listening fd в структуре). Старые poll'ы делали
блокирующую работу в init и только ставили `_done=true` в poll.

**net.h (полностью переписан, ~600 строк):** сокеты создаются
неблокирующими (POSIX `fcntl(O_NONBLOCK)`, Win32 `FIONBIO`; `WSAStartup`
лениво при первом net-вызове; `_tsc_sock_in_progress` = WSAEWOULDBLOCK /
EINPROGRESS). Poll честно пробует продвинуть операцию; EWOULDBLOCK →
fd в **wait-set** (`_tsc_net_wait_add(fd, want_write)`, max 64) + `_done=false`.
Между проходами драйвер зовёт `tsc_net_wait()`: `select` по wait-set ∪
cb-серверам, **таймаут 10 мс** (не бесконечный — таймеры/SM не голодают);
cb-форма `net.listen(port, h)` — accept-pump прямо в select-цикле (accept →
nonblock → `handler(&sock)` синхронно, реестр max 4). Завершение poll'а →
`_tsc_net_wait_remove(fd)`. **Degraded-контракт:** жёсткий провал connect →
done сразу с `_fd=-1`; операции на fd<0 → немедленный done (EOF/failed);
bind-провал → `srv._fd=-1`. readLine — тот же контракт io.h (EOF до байта →
null, `opt_String` гвард `TSC_OPT_STRING_DEFINED` в обоих заголовках).

**Драйверный хук (codegen.ts assemble):** хелпер `netWaitPolls(ind)`
возвращает `if (tsc_net_wait_pending()) tsc_net_wait();` ТОЛЬКО при
`this._stdNetImported` → не-net программы байтово идентичны (пины 10-async
не перевернулись, 267✓). Вставлен во все формы: static single/multi,
libuv+bg (idle-cb в lateLines), cooperative+bg, no-bg plain while.
**Готчи:** (а) `TSC_RUN_ASYNC` — файловый макрос runtime.h, трогать нельзя
(сломал бы не-net компиляцию) → для net+libuv+no-bg условие idle-cb
обобщено `(this._bgTasks?.length || this._stdNetImported)` с
`const bgT = this._bgTasks ?? []` (undefined .map — краш-риск); (б)
новая accept-форма `net.listen(port)` → `tsc_net_server_open(port)` →
`TscTcpServer`, `srv.accept()` / `srv.close()` — promoted-члены через
`ctx.exprToC` (`&self->srv`), не голой строкой.

**Кейс echo-server [R] — готчи дизайна:** (1) фрейминг — readLine ждёт '\n',
клиент шлёт `name + "\n"`, сервер `"ok\n"`, иначе взаимный дедлок навсегда;
эскейпы сквозные (lexer `decodeEscape` JS-семантика → `escapeCString`
обратно в C-`\n`); (2) детерминизм пина — «-start»-маркеры печатаются в
порядке spawn-слотов в первом проходе драйвера (B-start до A-start
зафиксирован), эхо-фаза печатает одинаковый «ok-done»×2 → пин не зависит
от interleaving TCP-хендшейков; (3) детект мультиплексирования = завершение
программы (trailing readLine первого хендлера блокирует весь драйвер на
старых poll'ах — дедлок); (4) два spawn-сайта для двух хендлеров
(односайтовый spawn #403), await внутри if — E415 (slicing не реализован),
все await в кейсе вне веток.

**Инфраструктура:** Win32-линковка [R] уже готова — runner сам вешает
`WIN32_LINK_FLAGS = ['-lws2_32']` (shared/toolchain.ts); MSYS2-gcc:
`/c/msys64/usr/bin/bash.exe --login -c 'export PATH="/mingw64/bin:$PATH"
&& cd /c/dev/fwmakc/tsclang/.tsclang-tmp && …'` (login-shell стартует в
msys-home, cd относительным путём падает — нужен msys-путь, как у раннера
toMsysPath).

**Прогон:** 14-stdlib 422 passed + 3 skipped (ndk-clang env + 2 скелета
string/{fromCharCode,search} без expected — НЕ регресс, те же до #338);
10-async 267 passed — драйверные формы не сломаны. Спека 14-stdlib-net.md
переписана честно (BSD sockets + select, НЕ libuv; контракт #338; degraded;
ограничения: sync DNS, IPv4, блокирующие readAll/udp-receive,
fetch/HttpServer/WS стабы, FD_SETSIZE=64 Win32), 14-stdlib-io.md —
ограничение мультиплексирования снято для net, INDEX — дельта-заметка
(счётчики не двигались: строки = passed-факт; арифметика #340 была на 1
выше факта, +1 echo-server закрыл разницу).

## §124 — #333: var-биндинги в fn-скоупе (история: канон var≡let) + #470: TDZ в template-интерполяциях

**Канон var — история (выбор C, три части, эмпирически):** (1) объявления var ≡ let,
включая TDZ — прямое раннее чтение до строки объявления в том же контексте
→ `error[E122]`; имя при этом привязывается к ближайшему function/module
скоупу (hoistFnScope — переобъявления во вложенных блоках легальны);
отложенные чтения из вложенных функций легальны (crossedFn → ok, доставка
продвижением в static global; вызов до строки объявления видит zero-value).
(2) var-циклы внутри функций ≡ let (per-iteration cells, замыкания видят
`0 1 2`). (3) top-level var-циклы — единый биндинг (#298 s3, static global).
**Суперседед #471 (§126): часть (1) заменена — объявления var теперь
hoist'ятся полностью (zero-value вместо E122); части (2)/(3) живы с
оговорками: for-var вне цикла hoist'ится при трипе, forof/forin вне цикла —
E430. TDZ/E122 остаётся только у let/const; for-init var до строки цикла —
E122 (граница стадий, не TDZ).**

**Корень раны зоны 3:** `preDeclareStmts` (semantics.ts) передавал
`hoisted=(varKind==='var')` → `resolveIdent` отдавал 'ok' на раннее чтение,
а кодоген эмитит в порядке исходника → тихий BAD-C у gcc. Обычный walk уже
передавал hoisted=false — внутренняя несогласованность. Фикс = 2 строки:
`declare(name, kind, node, /*hoisted*/ false, /*hoistFnScope*/ varKind==='var', true)`
в обоих кейсах (VarDecl/VarDecls) — флаг hoisted читается только в
resolveIdent, кодоген его не видит.

**#470 (bug, вскрыт при пробах #333):** template-интерполяции приходят в
AST как сырой исходник (`{kind:'expr', src}` — lexer строит части, парсер
вложения не парсит); старый `case 'TemplateLit'` обходил parts через
`this.expr(p)`, но у expr() нет кейсов 'str'/'expr' → идентификаторы `${…}`
НЕ резолвились вообще → E122/TDZ bypass → тихий BAD-C (кодоген ре-парсит
src сам: codegen/misc/closures.ts `_lex/_parse` — не тронут). Фикс: lexer
захватывает абсолютные line/col части (позиция после `${`, advance() уже
трекает); ast NativeTemplatePart + line/col; semantics `walkTemplateExpr`
— ре-парс сниппета, ребейз позиций (line 1 → baseLine, col = baseCol +
col − 1; line>1 → baseLine+line−1), обход `this.expr()`. Ошибки парсинга
сниппета → молча skip (кодоген репортит тем же ре-парсом, как раньше).
Native-блоки изолированы (kind:'Native', templateParts — semantics opaque,
не тронуты).

**Тесты (+7, 06:147→154):** hoisting/{var-tdz-error, var-tdz-fn-error} [E]
E122; hoisting/func-before-var-decl [R] отложенное чтение `42`;
closures/closure-body-var-loop [R] per-iteration `0 1 2`;
hoisting/template-{tdz,var-tdz,undeclared}-error [E] — интерполяции
резолвятся (let-TDZ / var-TDZ / undeclared через `${…}`). INDEX
синхронизирован с фактом раннера целиком (строки 04/07/08/09/12/13/16
отстали после волн #461–#336 — догон в дельта-заметке). Спеки: 01-design
(строка таблицы var), 02-variables (список :7 + TDZ-абзац), 06-functions
(var убран из хойст-списка; «не хойстятся» = let/const/var), 06-closures
(zero-init — только отложенное чтение; прямое раннее — E122), 16-compiler
(E122-абзац: let/const/var + интерполяции).

**Готча:** после правки packages/ast рекурсивный typecheck падает против
stale dist-деклараций — сначала `pnpm build`, потом `pnpm typecheck`.

## §125 — #314: аудит add — null fold/E120, float→f64, Number-лимиты, string-enum→string

Триаж 17 фактов аудита `add.audit-2026-11-27.md` (§7) → узкие фиксы, 14
корпус-тестов красные→зелёные (03:601→615). Ключевые инварианты:

**Null (спека 03-null, арбитраж #313):** fold ПРАВИЛО 1 — null-литерал в
операнде фолдится к нейтральному (числовое ядро `+ - * / % **` → 0,
конкатенация → ""). Готча №1: null в AST — ДВЕ репрезентации
(`Literal{litType:'null'}` и `Ident{name:'null'|'undefined'}`) — хелпер
`_isNullOperand` ловит обе; fold стоит в operators.ts ДО `**`-кейса и
ре-входит `exprToC` (ниже — pow/concat/decimal/template видят литералы, не
NULL-указатели). Готча №2: fold на верхнем узле не видит null в левом спине
`"a" + null + "b"` — `_foldNullConcatPart` в ОБОИХ точках возврата
`_flattenStringConcat`. Готча №3: inferType Binary без коррекции давал
void*-путь печати (`tsc_out_i32((int32_t)(uintptr_t)0 + 0)`) — `_nullToNum`
даёт null-операнду тип defaultNumber. ПРАВИЛО 2 — nullable-операнд
(`opt_`-тип) без сужения → E120 (деталь с TS-именем типа + spec-ссылкой);
inferType разворачивает narrowed и `??` сам → гварды/коалессы не задеты
(позитив-тесты green).

**Float-текст при integer-defaultNumber → f64** (TS-parity П2, НЕ E124):
`const a = 1.5` при i32-default — double; float/decimal-default сохраняет
свой тип; hex — integer-путь. ТРИ точки затирания (все закрыты):
inferLiteralCType (types.ts), vardecl.ts литерал-ветка (~1068) — обе
правлены; `_effectiveType` уже был корректен. На fpu:false — прежний запрет
float-литерала (scan в program.ts идёт раньше infer — AVR не открылся,
13-build зелёный).

**Number-лимиты:** MAX_VALUE/MIN_VALUE ВСЕГДА f64 (`DBL_MAX` /
`__DBL_DENORM_MIN__` — JS 5e-324 это ДЕНОРМАЛ, C DBL_MIN = наименьший
НОРМАЛИЗОВАННЫЙ 2.2e-308, не путать); F32_MIN/MAX→'float',
F64_MIN/MAX→'double', D8–D64→d*_t, USIZE_MAX→'size_t',
ISIZE_MIN/MAX→'ptrdiff_t' — типы в infer Number-блоке (раньше всё i32 →
E100 на аннотациях). decimalConsts — SCALED ints: d8 ±127, d16 ±32767,
d32 ±2147483647, d64_MAX `9223372036854775807LL` (scale d64 = 1e8/8, НЕ
1e10). MAX/MIN — алиасы defaultNumber (infer: PRIMITIVE_MAP[default];
dispatch: switch по всем 12 типам). Имена планов ADD-F014
(`MAX_USIZE`/`MIN_ISIZE`) не существуют — реализованные `USIZE_MAX`/
`ISIZE_MIN`/`ISIZE_MAX` зафиксированы в планах и 03-numbers.md.

**String-enum → string** (Ф13 + 2 попутных): член в `+` → 'String'
(Binary-infer кейс: `ctx.classes.get(lt)?.isStringEnum`; только `+`,
числовое ядро остаётся int — `NE.X + 1` арифметика); isStringExpr Member-кейс
(до Call-кейса); присваивание/инициализация в String-цель —
`STR_LIT_RUNTIME(${ec}_strings[...])` через готовый `_enumToStringExpr`
(conversion.ts) в vardecl (до retain-кейса, кейс сужен `!isEnum`) и assign
(после leftType, до `+=`/`=`/field). rodata-контракт #460: `_refcount==NULL`
→ retain/release no-op.

**Дивергенции (задокументированы):** `"s" + unknown` → E120 (TS OK —
осознанная П3-дивергенция, 03-special-types «Ограничения»); `null + n` →
`n` (D1, JS NaN/snull — нет); MIN_VALUE-денормал ≠ DBL_MIN.

**Спека (один коммит):** 03-numbers.md (float-текст-правило + пример
10.0→f64, 4 таблицы лимитов, MIN_VALUE-ноут), 03-null.md (статус
«Реализация отсутствует» → реализовано #314), 03-enum.md (раздел
«Строковый enum» — значение-строка), 03-special-types.md (unknown+операторы),
INDEX.md (615/3052 + дельта-заметка), add.plan.md/add.refactor.plan.md
(имена ADD-F014).

## §126 — #471: полный TS var-hoisting (сканер → pre-decl → демот)

**Архитектура — три слоя, единый сканер:** `misc/var-hoist.ts`
`scanVarHoist(ctx, stmts) → Map<name, ctype>` — walk тел с записью decls
(stmt / for-init / forof-binding, все с blockPath = node-identity цепочка
Block/Switch; for-decls несут owner-узел For) и uses (path + owners +
line/col). Trip = ∃ use не C-safe ∨ (stmt+for decls ≥ 2, forof excl).
C-safe(use) = blockPath(decl) — префикс blockPath(use) ∧ позиция decl ≤
позиция use; for-decl — owner ∈ use.owners. @static-декларации невидимы
скану. Границы → `error[E430]` (errorCode с params {detail}): не-скаляр
(string/массив/класс/указатель), forof/forin-биндинг вне цикла, captured
(Ident внутри fn/arrow/closure/spawn-границ, shadow-aware), volatile.
Скаляры: HOIST_SCALARS set + `/^(u?int(8|16|32|64)_t|d(8|16|32|64)(_t)?)$/`.
Тип — annotation → Literal → callee-инфенс; НИКОГДА `ctx.inferType` в
сканере (тянет pending fn bodies, переворачивает порядок C-эмиссии).
TemplateLit expr-части — source-строки, НЕ AST — skipped v1; #473
спец-обход (считает Ident-хойст-юзами) — см. §128.

**Роуты эмиссии — один флаг-контракт:** `SymbolInfo._hoistedVar` +
`ctx._varHoistPreDecls: Map<name, ctype>` + `ctx._fnBodyScanTarget: Block`
(one-shot, identity-check в stmt.ts visitBlock между litHeapifyStack.push
и _preScanNestedFns — прочие ~20 visitBlock-сайтов ложных триггеров не
дают). Fn-маршрут `ctx.visitFnBody(body, lines, depth)` (codegen.ts,
3 сайта в func.ts: ISR depth 1 / visitFuncDecl depth 0 — class-методы
тоже / extension depth 0; finally-restore Map) — эмитит
`${ct} ${name} = 0;` (ISR — с indent `' '*ctx.indent*depth`, fn-тела
пост-индентит assembly-консьюмер) + `ctx.define(_hoistedVar)`. Module-маршрут
(program.ts, скан между `ctx._valueEdges = adj` и #298 s3 статик-флашем —
после Phase A, реестры уже полны; E129-style isTscError bag для E430 —
раннеру нужен `error[E430]:` header): push в `_loopVarGlobals` →
`static ${ct} ${name};` БЕЗ `= 0` (C statics zero-init); s3-промоученные
имена (`_loopVarGlobal`/`_promotedGlobal`) — flag-extension, не redefine;
`_funcRefVars`-имена skip (#298 s1). `_cAlias = prefix + name` при
modulePrefix.

**Демоты:** vardecl.ts — перехват после cell-var-блока
(`node.varKind==='var' && ctx._varHoistPreDecls?.has(node.name)`) →
bare no-init early return / присваивание с expectedType из Map;
control-flow.ts For-сайты :1287/:1326 — `_gsym?._loopVarGlobal === true ||
_gsym?._hoistedVar === true` → initC = присваивание; dispatch.ts 'VarDecl'
case-head → `ctx.visitStmtInMain(node)` (top-level For/If/ExprStmt идут
default → visitStmtInMain сами). forOfBinding (semantics.ts) —
`declare(…, varKind==='var' ? hoistFnScope)`: var-биндинг переживает pop
цикла, иначе err-forof попал бы в E122-undeclared до E430.

**Граница for-init:** for-var до строки цикла — E122 (for-init не
pre-declared: стадийная граница; template-var-tdz-error остался [E] E122
по этой причине); after-loop — легален (for-var-after-loop [R] → 3).

**Тесты:** 06/hoisting 24 ✓ (9 новых + var-tdz{,-fn}-error [E]→[R]
zero-value 0 + 13 старых пинов); регрессия ~1900 (02/03/04/05/06/08/09/12)
0 провалов; 06: 160→169, 3063→3072. Спека: 06-functions (hoisting-секция
переписана), 02-variables, 16-compiler (E122), 06-closures (3 stale-строки
«var не hoist'ится внутри функций»), INDEX, book/TOC. Follow-up #473
(8 пунктов: forof demote, nested-fn scans, mixed redeclare, VarDestruct,
captured, TemplateLit expr-parts, Match-shadow, null/bigint) — ЗАКРЫТ,
см. §128.

**Готчи:** (а) раннер импортит компилятор из dist — после ЛЮБОГО правки
src обязателен `pnpm build`, иначе гоняешь stale код; (б) module-статик —
без `= 0` (C-конвенция), fn-pre-decl — с `= 0`; (в) тестовый input с
`String` вместо `string` ловит E106 ДО сканера — типы в тестах lowercase;
(г) INDEX-строки много-дефисных секций парсятся регексом
`/^\| \`([^\`]+)\` \| (\d+) \|/gm` — считай совпадения по нему, не по ls;
(д) гх-комментарии с `${…}`-примерами в double quotes едятся bash —
пиши через --body-file.

## §127 — #469+#472: E419-гейты имён std-модулей (import/call/closed-map/value-position)

**Механика (общая):** diag E419 ({detail}-строка) + did-you-mean при
Левенштейне < 3 (`_editDistance`, экспорт emit-helpers), lookup-guard —
пользовательский символ с тем же именем не перехватывается. Import-гейт:
опциональное `knownNames?: string[]` в StdlibModule (stdlib-registry),
проверяется в `handleStdlibImport` ПОСЛЕ platformCheck ДО handler'ов
(семантика декларирует импорты слепо — codegen раньше не валидировал).
Call-гейт: карта known-members рядом с диспатч-ветками (`_HAL_MEMBERS`
calls/stdlib.ts, `_AVR_OBJ_MEMBERS` calls/builtin.ts — обе экспорт,
синхронны веткам), throw в конце диспатча.

**#472 — четыре гейта за пределами #469:** (1) std/avr import knownNames
ПРОИЗВОДНЫЙ от `Object.keys(_AVR_FUNC_MAP)` + SleepMode + avr/ADC/PWM
(карты перенесены выше STDLIB_MODULES — TDZ; hand-copy дрейфил бы);
`_handleStdAvr` else-ветка регистрирует объекты явно (avr/ADC/PWM only),
unknown имя остаётся незарегистрированным (→ E419 на call, как std/nes).
(2) call-гейт `_AVR_OBJ_MEMBERS`. (3) SleepMode — закрытая карта в
`_avrSleepModeToC` (прежде фолбэк `SLEEP_MODE_<UPPER>` для любого X —
4-я дыра, найдена при реализации, та же семья). (4) PinMode — закрытая
карта в expr/dispatch Member-ветке с user-guard
`!ctx.lookup('PinMode') && !ctx.classes.has('PinMode')` —
пользовательский enum теперь shadow'ит builtin как в TS (раньше builtin
молча перекрывал пользовательский символ).

**Value-position гейт (там же, после PinMode-ветки):** member-expr БЕЗ
вызова на hal (`ctx._stdHalImported && !ctx.lookup(name)` →
`_HAL_MEMBERS`) и avr (`sym._isAvrObj` → `_AVR_OBJ_MEMBERS`): все члены
call-only, C-символа нет — известный → `is call-only — write 'X.y()'`,
неизвестный → not-a-member + did-you-mean. Routing-инвариант:
члены-ВЫЗОВЫ идут через call-диспетчер (`_dispatchStdHal`/
`_dispatchBuiltin`, callee-Member) и не зацеплены гейтом; гейт живёт
только в exprToC value-позиции; `avr.sleep(SleepMode.Idle)`-аргументы
резолвятся до гейта через `_avrSleepModeToC`/PinMode-ветку.
Import-cycle безопасен: calls/* импортят из codegen.js/ast type-only.

**Ключ-файндинг:** БЕЗ импорта `PinMode.X`/`DMA.X` уже падают E122
undeclared identifier (hal/avr-неймспейсы — не scope-символы, голый
Ident → verbatim → семантика E122) — дыры существуют только при
состоявшемся импорте; запланированный PinMode import-гейт DROPPED
(churn без дыры).

**Тесты/спека:** +6 [E] 14-stdlib (avr: err-avr-unknown-import,
err-avr-unknown-obj-method, err-sleepmode-unknown-member; hal:
err-pinmode-unknown-member, err-hal-member-expr-value,
err-hal-member-expr-cond; meta.json `{"profile":"avr"}` для embedded);
14-stdlib 426→432, 3072→3078; регрессия 06/07/02/03 = 1050 ✓.
E419-тексты пинятся в expected.error — раннер матчит trimmed substrings
(runner.ts:792-805). Спека: 14-stdlib-avr.md + 14-stdlib-hal.md (разделы
«Гейты имён»), INDEX.

## §128 — #473: var-hoisting follow-up (forof-демот, nested-тела, VarDestruct, E431) — a5bba652

**Двухслойность var-hoisting (ключевая архитектура):** (а) semantics.ts
`preDeclareStmts`/`preDeclareDestruct` — прехойст ИМЁН для resolveIdent
(иначе юз-до-дека = ложный E122 до codegen; destruct: pattern-имена
obj {name, alias?} / arr {name?}+holes как plain var, declare(…, hoisted),
покрывает multi-declarator `var a = 1, { x } = pt;`); (б) codegen
`scanVarHoist` — pre-decl C-клетки + демот эмиссии. Слои согласованы:
declarePatternItems перезаписывает pre-запись, ранние юзы уже
зарезолвились против неё (hoisted → ok).

**Три visitFnBody-сайта для вложенных тел (#473 п.2):** nested-fns.ts
(именованные nested fn), closures.ts:511 (CAPTURING arrows),
new-expr.ts `_hoistArrowImpl`:594 (THIRD site — non-capturing стрелки
`let f = (): i32 => …` идут expr/dispatch.ts:902 'Arrow' →
`ctx.hoistArrow` → new-expr.ts, НЕ через closures-ветку; подход-комментарий
планировал 2 сайта, red-тест вскрыл третий — closures-ветка просто не
исполнялась). Через hoistArrow же бесплатно покрылись map/forEach/
setInterval-колбэки. Готч: `closures.ts` ≠ «все стрелки» — только
захватывающие; путь эмиссии ищи от dispatch-case, не от файла.

**Сканер-фиксы стейджа 1:** template-var forward-use (TemplateLit
expr-части — source-строки; спец-обход считает Ident-хойст-юзами);
match-pattern shadow-capture (shadowed имя в match-arm не выбивает
captured-гейт); null/bigint init (хойстятся, scalar-гейт пропускает).

**VarDestruct (#473 п.4):** сканер регистрирует pattern-имена как деклы;
`declCellClass` ЗЕРКАЛИТ выбор эмиссионной ветки destruct.ts — annotated
obj → move-copy (`var { x }: Pt = p` — клетка поля, `p = (Pt){0}` в
демоте), tuple/Array_ elem → копия элемента, un-annotated borrow-ветка
(указатель) — не хойстится (pointer cells never hoist). Демот-гейты
`ctx.lookup(alias)?._hoistedVar === true` во всех бинд-ветках destruct.ts
(deferredAnon, ObjLit, annotated-move, obj-fallback, tuple, Array_
regular, arr-fallback). Порядок E430-гейтов: E431 (destruct-exempt) →
tripped → captured («is captured by a nested function …») → unknown
(«destructured without a statically known type … annotate») → borrow
(«borrows 'int32_t *' … annotate to move-copy») → volatile → non-scalar.

**forof/forin var (#473 п.1):** `forOfBinding` hoistFnScope выживает pop
цикла → биндинг fn-скоупный; демот присваиванием на каждую итерацию;
юз ПОСЛЕ цикла легален (последнее значение). Non-scalar elem с чтением
вне итерации → E430. Паттерн-биндинги `for (var { x } of …)` остаются
loop-scoped (E122 после цикла) — демота паттерна в общую клетку нет.
E122-границы стадий: юз for-init/forof var ДО строки цикла = E122
(pre-decl не тянется выше цикла).

**E431 mixed-type redeclare:** `var x: i32 = 1; … var x: f64 = 2.0;` —
первая декларация владеет клеткой (TS2403-парити); destruct-деклы exempt
(borrow-клетка — эмиссионная деталь, TS-тип поля не меняет).

**Границы покрытия (зарегистрированы):** stdlib-колбэки через голый
visitBlock (reactive effect/computed, ws-хендлеры — stdlib.ts
:383/:453/:548/:594/:632, emit-helpers.ts:114/:397) НЕ сканируются —
молчаливый C-фейл вместо E430 → #476. forof по string-литерал-массиву —
биндинг int32_t вместо String (pre-existing, elemType-выбор forof-литерала
вне диффа #473) → #475. captured-гейт из #471 существовал без теста —
добавлен err-var-captured-hoist (граница задокументирована спекой).

**Тесты/спека:** +15 06-functions/hoisting (сьют 24→39), 06: 169→184;
полная регрессия 16 фаз ~3000 ✓ (02 161, 03 ~620, 04 302, 05 61, 07 105,
08 ~363, 09 264, 10 ~269, 11 52, 12 35, 13 134, 14 ~426, 15 25, 16 66,
book 6). Спека: 06-functions (hoisting-раздел, границы E430/E122/E431),
05-for-of (снята устаревшая «var не hoist'ится внутри функций»),
02-variables (обе сводные строки), INDEX.

**Готчи:** (а) grep-фильтр runner-вывода `| tail -1` давал пустой счётчик
— tail -2 или полный tail; (б) win32 grep -rl даёт пути с `\` — awk на
них фаталил, для скана корпуса node -e; (в) CRLF ломает comm/sed-сверку
списков (сортировка сбита \r) — сверяй прямым grep имён; (г) счётчики
Index/corpus сверяй с фактическим `find … | wc -l`, а не с памяти.
