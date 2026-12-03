# Error-ownership matrix — inventory (#350/#351 probe)

33 cases: expected.c = CURRENT codegen (fact), expected.out / target-C = SPEC
(goal). Red = hole. Written 2026-12-03 after code audit; classified by severity.
Counters via `tsc_debug_live_strings()` (desktop only; AVR = static ring pool,
release is a no-op there by design).

**Fix series #353 in progress** (invalid-C only, leaks stay for scope-exit
refactor #354): fix 1 — throws-fn array slot-assign (6f37c974); fix 2 —
throws-call assignment pose (a067580a); fix 3 — loop-body cleanup mark
(e810610f); fix 4 — union-catch base binding (854f1956); fix 5 — inherited
`._base` member resolution + `a[a.length]=v` push idiom + checked-get macro for
class elements. Remaining BAD-C cluster: async/spawn `_arg_0` ctor + `consume`
emission order (fix 6).

## Legend
- **LEAK-N** — N payload strings leaked per run (counter)
- **BAD-C** — generated C does not compile (worst class: the construct is unusable)
- **LOST** — error silently swallowed / control flow lies
- **WRONG-SEM** — statement after throw still executes
- **OK** — current behavior already matches the target

## Results (2026-12-03, develop @ 8f533365)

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
| mx-async-catch-arm-end | **BAD-C** | throw in async uses `_arg_0` (stale ctor param) instead of real arg; catch `.message` not resolved to `._base.message` |
| mx-async-autoprop-payload | **BAD-C** | same ctor bug (runtime probe of the lost-error hole blocked) |
| mx-async-throw-new-from-catch | **BAD-C** | same |
| mx-async-return-from-catch | **BAD-C** | + `implicit declaration of 'consume'` — async fn used before emitted |
| mx-async-finally-no-catch | **BAD-C** | same ctor bug |

Code-audit facts behind these (async-stmt.ts): binding is a struct copy w/o
retain; `_await_N._result.error` never freed by anyone; auto-propagation goes
`goto _cleanup` WITHOUT copying the error into `self->_result` (caller sees a
zero-filled error — wrong tag for multi-throw = UB at the caller); `_cleanup`
releases only promoted string/class/array fields.

### Spawn / threads
| case | status | hole |
|---|---|---|
| mx-spawn-ok-env-freed | OK | control (non-throws path frees env) |
| mx-spawn-throw-payload-freed | **BAD-C** | same `_arg_0` ctor bug |
| mx-spawn-throw-skips-rest | **WRONG-SEM** | `env->result = …` emitted inline, no return → statements after throw RUN (confirmed: "after-throw" printed) |
| mx-spawn-throw-observed | BAD-C (blocked) | same `_arg_0` ctor bug — cannot compile today; fact-pinning intent kept (after the ctor fix it compiles and pins today's swallow: join never reads `env->result`; target semantics needs a decision, report §5) |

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
(updated 2026-12-03 after fix series #353 fixes 1-5: all non-async invalid C closed)
1. **BAD-C × 7** — async/spawn throw ctor `_arg_0` + `consume` emission order (5 async + spawn-payload-freed + spawn-observed) — fix 6 pending
2. **LOST × 1** — try/finally w/o catch silently converts error to ok (control-flow lie; also the async auto-prop variant per code audit)
3. **WRONG-SEM × 1** — spawn throw does not stop the body
4. **LEAK × 8 case-runs** — break/continue/return exits, throw-new-from-catch, dropped value slot, container leaks (array-free no element destruct / X_free no cascade / concat in console.log) — scope-exit pass #354
5. **OK × 10 controls + 6 recovered** — controls prove what already works; recovered: array-redecl ×2, loop-catch cleanups, union-catch bind, try-value assign, containers ×3 (C-valid, leaks only)

## Not covered by cases (audit-only)
- Async auto-prop zero-filled error at caller (blocked by ctor BAD-C; audit: async-stmt.ts:120-127)
- `_cleanup` label in async never frees `_await_N._result.error`
- env strings copied into spawn env without retain (double-own once payload BECOMES observed)
- catch param outside move-tracking (`throw e; e.message` compiles silently)
