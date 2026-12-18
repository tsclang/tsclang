# Error-ownership matrix — inventory (#350/#351 probe)

34 cases, **all green as of 2026-12-04**. Written 2026-12-03 after a code
audit (expected.c = CURRENT codegen fact, expected.out = SPEC goal, red =
hole); the #353/#354/#355 fix series turned every case green. Now the matrix
pins the fixed behavior: every case is [R], expected.out is the verified
runtime stdout. Counters via `tsc_debug_live_strings()` (desktop only; AVR =
static ring pool, release is a no-op there by design).

**Fix series complete:**
- **#353** (invalid-C only, 6 fixes): throws-fn array slot-assign (6f37c974);
  throws-call assignment pose (a067580a); loop-body cleanup mark (e810610f);
  union-catch base binding (854f1956); inherited `._base` member resolution +
  `a[a.length]=v` push idiom + checked-get macro for class elements (37ce422f);
  async/spawn cluster. **No BAD-C cases remain.**
- **#354** (scope-exit + ownership): live error-slot flush on early exits,
  arm-end free + resumption after try, payload moves, container ownership
  cascade. Closes the sync LEAK/LOST rows and the async WRONG-SEM/LOST rows.
- **#355** (observation): p.4 — early exits from async catch arms; p.13 —
  join observes worker errors (spawn rows below).

## Legend
(historical — no open rows remain; `was` columns keep the audit snapshot)
- **LEAK-N** — N payload strings leaked per run (counter)
- **BAD-C** — generated C does not compile (worst class: the construct is unusable)
- **LOST** — error silently swallowed / control flow lies
- **WRONG-SEM** — statement after throw still executes
- **OK** — behavior matches the target

## Results — final (2026-12-04, develop @ 8595adcd; audit snapshot 2026-12-03 in `was`)

### Sync — catch exits
| case | status | note |
|---|---|---|
| mx-sync-arm-end | OK | control |
| mx-sync-arm-end-goto | OK | control (goto-fn, catch consumes) |
| mx-sync-propagate-goto | OK | control (`?` out of goto-fn — no leak, refcount in heap header) |
| mx-sync-catch-break | OK (was LEAK-1) | #354: live-slot flush before `break` (`_resultSlotStack` + `_emitLiveSlotFrees`) — after=0 |
| mx-sync-catch-continue | OK (was LEAK-3) | same flush before `continue`, per iteration — after=0 |
| mx-sync-catch-return | OK (was LEAK-3) | flush before `return true` — the VALUE exit; the old note claimed `return e`, but the case never returned the catch param (map lie caught by #431) — after=0 |
| mx-sync-catch-return-goto | OK (was LEAK-3) | same VALUE exit in goto-fn form — after=0 |
| mx-sync-catch-return-error | RED (#431) | `return e` (the catch param itself): payload packs into the value slot, NO owner frees it — after=3 LEAK. Value-slot ownership bug, triaged |
| mx-sync-throw-new-from-catch | OK (was LEAK-3) | `throw new` flushes live slots first; `throw e` rethrow moves ownership (no free, no double-own) — after=0 |
| mx-sync-rethrow-ident | OK | control (single ref travels up) |
| mx-sync-rethrow-alias | OK | control |
| mx-sync-rethrow-array-elem | OK | control |
| mx-sync-rethrow-wrap-call | OK | control |
| mx-sync-finally-with-catch | OK | control |
| mx-sync-finally-no-catch | OK (was **LOST**) | #354: error propagates through `finally`, payload released once at the outer catch — after=0 |
| mx-sync-multi-throw-loop | OK (was **BAD-C**) | union-catch binds `e` to the shared `TscError` base (ternary chain over the tag); `e` is a borrow, Result_free owns |
| mx-sync-catch-owned-locals | OK (was **BAD-C**) | fixed by loop-body mark: only the loop's own body block feeds `_loopBodyCleanups`; nested blocks (catch arm) release owned locals at their scope end inside the block |
| mx-sync-value-slot-dropped | OK (was LEAK-3) | #354: `droppedValueRelease` — happy-path value (dynamic string) discarded in try is released — after=0 |
| mx-sync-value-slot-captured | OK (was **BAD-C**) | fixed by assign-pose try emission: `if (_res.ok) { tsc_string_release(v); v = _res.value; }` — after=0 |
| mx-assign-autoprop | OK | `v = make()` bare inside a throws fn auto-propagates + moves value; bare outside → E415 (err-bare-throws-assign) |
| — (found while testing) | resolved | `const s = <Result>.value` unwrap VarDecl in ok-arm: verified 2026-12-04 by repro (alternating ok/fail ×4, string released on scope exit) — after=0 |
| mx-sync-array-redecl | OK (was **BAD-C**) | empty/non-empty literals assign the pre-declared slot instead of redeclaring (fix 1, 6f37c974); goto+rethrow probe unblocked |
| mx-sync-rethrow-alias-goto | OK (was **BAD-C**) | same slot-assign fix (fix 1, 6f37c974) |

### Async
| case | status | note |
|---|---|---|
| mx-async-catch-arm-end | OK (was OK-C / WRONG-SEM) | #354: catch arm frees the slot at arm end and **resumes** after the try — 3 iterations, message ×3, after=0 |
| mx-async-autoprop-payload | OK (was OK-C / LOST) | #354: auto-prop moves the payload into `self->_result` (single ownership) — caller's catch sees the message, after=0 |
| mx-async-throw-new-from-catch | OK (was OK-C / WRONG-SEM+LEAK) | resumption + #355 p.4: `throw new` flushes the caught slot first — message ×3 + second error, after=0 |
| mx-async-return-from-catch | OK (was OK-C / LEAK-3) | #355 p.4: return from arm flushes live slots; await-lift hoists `console.log(await consume(x))` into `const _aw_N` — after=0 |
| mx-async-finally-no-catch | OK (was OK-C / LOST) | cleanup runs, error propagates to the caller — cleanup line + message, after=0 |

#431 async-shoulder debt payment (9 cells attempted, 4 green / 5 red):

| case | status | note |
|---|---|---|
| mx-async-catch-break | OK | break from the async arm: payload freed, loop exits after iteration 1 — after=0 |
| mx-async-catch-continue | OK | continue from the async arm, 3 resumptions — after=0 |
| mx-async-rethrow-ident | OK | `throw e` through the state machine — single ref, after=0 |
| mx-async-rethrow-wrap | OK | identity wrapper `wrapErr(e)` — conservative transfer, after=0 |
| mx-async-finally-with-catch | RED (#431) | try/catch/finally: payload leaks on the catch+finally path — after=3 |
| mx-async-catch-return-error | RED (#431) | `return e` from the async arm — same value-slot-ownership class as sync: after=3 |
| mx-async-value-slot-dropped | RED (#431) | discarded happy-path value (dynamic string) never released — after=3 |
| mx-async-multi-throw-loop | RED (#431) | union-catch bind `e` undeclared in main_poll — INVALID C at gcc |
| mx-async-rethrow-alias | RED (#431) | `const t = e` local inside the async arm undeclared across resumption — INVALID C at gcc |

The five RED rows are real ownership bugs the sync shoulder never tripped —
filed for fix, not avoided (П6). Map entries land only when the cell goes green.

Fix 6 also: await-call arguments are copied into the callee state frame
(`self->_await_N.<param> = <arg>`) — previously silently dropped (callee polled
a zero-filled frame); nested awaits inside expressions are hoisted into
`const _aw_N` temps (10-async forof-await-* expected.c regenerated — arguments
now actually reach the callee).

### Spawn / threads
| case | status | note |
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
| case | status | note |
|---|---|---|
| mx-container-array-of-errors | OK (was OK-C / LEAK) | #354 ownership cascade: `tsc_array_free_<X>` destructs class elements; inherited `.message` routes via `._base` (fix 5) — after=0 |
| mx-container-class-error-field | OK (was OK-C / LEAK) | #354: `X_free` cascades into class-typed fields — after=0 |
| mx-container-closure-capture | OK (was OK-C / LEAK) | #354 scope-exit: concat temp in `console.log` released; captured slots normalize `Cls *` → `Cls` (fix 5) — after=0 |

### AVR
| case | status | note |
|---|---|---|
| mx-avr-throw-catch | OK (C-snapshot) | no malloc/free on error path; strings land in the 256-byte ring pool; release is no-op — no leaks possible, price: silent overwrite of long-lived messages under churn (platform trade-off, document) |

## Severity ranking — final state (2026-12-04)

**Zero open holes in the matrix.** Historical distribution at audit time
(2026-12-03, pre-fix): LOST ×3, WRONG-SEM ×3, LEAK ×11 case-runs, BAD-C ×10.
Closed by: #353 (BAD-C), #354 (scope-exit/ownership — leaks + LOST +
async resumption), #355 p.4 (async early exits) and p.13 (spawn observation).
Known gaps that live outside this matrix are tracked in open issues
(#352, #356–#362).

## Not covered by cases (audit-only)
- ~~Async auto-prop zero-filled error at caller~~ — pinned by mx-async-autoprop-payload (runtime green)
- ~~`_cleanup` label in async never frees `_await_N._result.error`~~ — resolved (#351): verified 2026-12-04 by repro (bare throws-await outside try in a throws fn: payload moves into `self->_result`, released once at the caller's catch — after=0)
- ~~env strings copied into spawn env without retain~~ — resolved by evidence: all mx-spawn-throw-join-* cases are runtime-green with after=0, including string-concat payloads that become observed via join (#355 p.13)
- catch param outside move-tracking (`throw e; e.message` compiles silently) — still open
