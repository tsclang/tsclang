# Error-ownership matrix — inventory (#350/#351 probe)

34 cases: expected.c = CURRENT codegen (fact), expected.out / target-C = SPEC
(goal). Red = hole. Written 2026-12-03 after code audit; classified by severity.
Counters via `tsc_debug_live_strings()` (desktop only; AVR = static ring pool,
release is a no-op there by design).

**Fix series #353 complete** (invalid-C only, leaks stay for scope-exit
refactor #354): fix 1 — throws-fn array slot-assign (6f37c974); fix 2 —
throws-call assignment pose (a067580a); fix 3 — loop-body cleanup mark
(e810610f); fix 4 — union-catch base binding (854f1956); fix 5 — inherited
`._base` member resolution + `a[a.length]=v` push idiom + checked-get macro for
class elements (37ce422f); fix 6 — async/spawn cluster (see below). **No
BAD-C cases remain.**

## Legend
- **LEAK-N** — N payload strings leaked per run (counter)
- **BAD-C** — generated C does not compile (worst class: the construct is unusable)
- **LOST** — error silently swallowed / control flow lies
- **WRONG-SEM** — statement after throw still executes
- **OK** — current behavior already matches the target

## Results (2026-12-03, develop @ 37ce422f + fix 6)

### Sync — catch exits
| case | status | hole |
|---|---|---|
| mx-sync-arm-end | OK | control |
| mx-sync-arm-end-goto | OK | control (goto-fn, catch consumes) |
| mx-sync-propagate-goto | OK | control (`?` out of goto-fn — no leak, refcount in heap header) |
| mx-sync-catch-break | LEAK-1 | break exits arm before Result_free |
| mx-sync-catch-continue | LEAK-3 | same, per iteration |
| mx-sync-catch-return | LEAK-3 | non-throws fn consumes error, nobody releases |
| mx-sync-catch-return-goto | LEAK-3 | same |
| mx-sync-throw-new-from-catch | LEAK-3 | old payload never released when arm throws new |
| mx-sync-rethrow-ident | OK | control (single ref travels up) |
| mx-sync-rethrow-alias | OK | control |
| mx-sync-rethrow-array-elem | OK | control |
| mx-sync-rethrow-wrap-call | OK | control |
| mx-sync-finally-with-catch | OK | control |
| mx-sync-finally-no-catch | **LOST** | `if (!_res.ok) { }` empty block: error destroyed, fn returns ok=true — silent swallow + lie |
| mx-sync-multi-throw-loop | OK (was **BAD-C**) | union-catch binds `e` to the shared `TscError` base (ternary chain over the tag); `e` is a borrow, Result_free owns |
| mx-sync-catch-owned-locals | OK (was **BAD-C**) | fixed by loop-body mark: only the loop's own body block feeds `_loopBodyCleanups`; nested blocks (catch arm) release owned locals at their scope end inside the block |
| mx-sync-value-slot-dropped | LEAK-3 | happy-path value (dynamic string) discarded in try → never released |
| mx-sync-value-slot-captured | OK (was **BAD-C**) | fixed by assign-pose try emission: `if (_res.ok) { tsc_string_release(v); v = _res.value; }` — after=0 |
| mx-assign-autoprop | OK (new) | `v = make()` bare inside a throws fn auto-propagates + moves value; bare outside → E415 (err-bare-throws-assign) |
| — (found while testing) | LEAK (for #354) | `const s = <Result>.value` unwrap VarDecl inside try ok-arm: `String s` never released on scope exit (loop/if block) — scope-exit pass territory |
| mx-sync-array-redecl | OK-C (was **BAD-C**) | empty/non-empty literals assign the pre-declared slot instead of redeclaring (fix 1, 6f37c974); goto+rethrow probe unblocked |
| mx-sync-rethrow-alias-goto | OK-C (was **BAD-C**) | same slot-assign fix (fix 1, 6f37c974) |

### Async
| case | status | hole |
|---|---|---|
| mx-async-catch-arm-end | OK-C / WRONG-SEM (was **BAD-C**) | fix 6: throw pre-declares `String _arg_N` temp, `.message` routes via `._base`, no release (ownership moves into `_result` — leak is #354). Runtime fact now visible: catch arm sets `self->_done = true` → the whole state machine ends after iteration 1 of 3 (no resumption point after catch) — #354 |
| mx-async-autoprop-payload | OK-C / LOST (was **BAD-C**) | same fix 6; runtime fact: auto-propagation `goto _cleanup` without copying the error into `self->_result` → caller's catch sees a zero error, payload never printed — #354 |
| mx-async-throw-new-from-catch | OK-C / WRONG-SEM+LEAK (was **BAD-C**) | same catch-resume hole as catch-arm-end (1 iteration) — #354 |
| mx-async-return-from-catch | OK-C / LEAK-3 (was **BAD-C**) | fix 6 + await-lift: `console.log(await consume(x))` hoists to `const _aw_N = await ...` (direct `consume(...)` call in C is gone); full stdout correct, only `after=3` differs — #354 |
| mx-async-finally-no-catch | OK-C / LOST (was **BAD-C**) | error destroyed by finally-no-catch (async variant of the sync LOST hole) — #354 |

Fix 6 also: await-call arguments are copied into the callee state frame
(`self->_await_N.<param> = <arg>`) — previously silently dropped (callee polled
a zero-filled frame); nested awaits inside expressions are hoisted into
`const _aw_N` temps (10-async forof-await-* expected.c regenerated — arguments
now actually reach the callee).

### Spawn / threads
| case | status | hole |
|---|---|---|
| mx-spawn-ok-env-freed | OK | control (non-throws path frees env) |
| mx-spawn-throw-payload-freed | OK | #355 p.13: payload moves out of `env->result` into the catch slot (arm-end frees it), env freed on both paths — after=0 |
| mx-spawn-throw-skips-rest | OK | #355 p.13: the throw now surfaces through join into the catch arm ("after-throw" still never printed) |
| mx-spawn-throw-observed | **E415** | #355 p.13: the silent drop is forbidden — join outside try in a non-throws fn is a compile error (was a CURRENT-FACT pin of the old swallow) |
| mx-spawn-throw-join-try | OK | #355 p.13: join in try diverts to the catch arm with the worker's payload (marker mechanism of throw sites) |
| mx-spawn-throw-join-propagate | OK | #355 p.13: join outside try in a throws fn moves the payload into `self->_result` and unwinds |
| mx-spawn-throw-join-happy | OK | #355 p.13: happy path — env freed, execution continues after the try |
| mx-spawn-throw-join-errclass | **E415** | #355 p.13: caller `throws AppError` + spawn `throws OtherErr` — payload cannot move into a differently-typed Result |

### Containers
| case | status | hole |
|---|---|---|
| mx-container-array-of-errors | OK-C / LEAK (was **BAD-C**) | C compiles now: `_ensureArrayGetCheckedMacro` generates the class-element twin of the runtime macro; inherited `.message` routes via `._base` (fix 5). Remaining: generic `tsc_array_free_<T>` never destructs class elements — #354 |
| mx-container-class-error-field | OK-C / LEAK (was **BAD-C**) | C compiles now: field-access `.message` routes via `._base` (fix 5). Remaining: `X_free` never cascades into class-typed fields — #354 |
| mx-container-closure-capture | OK-C / LEAK (was **BAD-C**) | C compiles now: captured class slots normalize `Cls *` → `Cls` before the class lookup, `env->e->_base.message` emitted (fix 5). Remaining: concat result in `console.log` never released (after=3) — #354 |

### AVR
| case | status | note |
|---|---|---|
| mx-avr-throw-catch | OK (C-snapshot) | no malloc/free on error path; strings land in the 256-byte ring pool; release is no-op — no leaks possible, price: silent overwrite of long-lived messages under churn (platform trade-off, document) |

## Severity ranking
(updated 2026-12-03 after fix series #353 complete: **no invalid C remains**)
1. **LOST × 3** — try/finally w/o catch (sync + async), async auto-prop zero-error at caller (control-flow lie)
2. **WRONG-SEM × 3** — spawn throw does not stop the body; async catch arm ends the whole state machine instead of resuming (1 iteration of 3)
3. **LEAK × 11 case-runs** — break/continue/return exits, throw-new-from-catch, dropped value slot, async/spawn payload ownership (struct copy w/o retain), container leaks (array-free no element destruct / X_free no cascade / concat in console.log) — scope-exit pass #354
4. **OK × 17 controls + recovered** — controls prove what already works; recovered by the series: array-redecl ×2, loop-catch cleanups, union-catch bind, try-value assign, containers ×3 (C-valid), async/spawn ×5 (C-valid; spawn-throw-observed fully green)

## Not covered by cases (audit-only)
- ~~Async auto-prop zero-filled error at caller~~ — now pinned by mx-async-autoprop-payload runtime fact
- `_cleanup` label in async never frees `_await_N._result.error`
- env strings copied into spawn env without retain (double-own once payload BECOMES observed)
- catch param outside move-tracking (`throw e; e.message` compiles silently)
