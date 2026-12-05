/* std/embedded.h — TSClang embedded runtime: hashmap, tasks, hash utils */
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>
#include <string.h>

/* DJB2 hash for String keys. String bytes must go through _tsc_str_get:
 * on AVR a literal's .data points into PROGMEM (#364) — a plain data-space
 * dereference reads I/O garbage and the hash changes between calls whenever
 * the compiler stops constant-folding the load (real functions vs inlined
 * statement-expression macros). */
static inline uint32_t tsc_djb2(String s) {
    uint32_t h = 5381;
    for (size_t i = 0; i < s.length; i++)
        h = ((h << 5) + h) + (uint8_t)_tsc_str_get(&s, i);
    return h;
}

/* ---- HashMap (#364) ---- *
 * The HashMap_K_V struct typedef and the tsc_hashmap_<op>_K_V operation
 * functions (open addressing, djb2 + linear probe over String keys) are
 * generated into the .c output per specialization by codegen; tsc_djb2
 * below is the shared hash they build on.
 */

/* ---- Tasks scheduler (cooperative, polling-based) ---- */

#define tsc_tasks_add(_tsc_tasks, _tsc_name, _tsc_fn, _tsc_state) do { \
    size_t _ti = (_tsc_tasks)->_count; \
    if (_ti < sizeof((_tsc_tasks)->_slots) / sizeof((_tsc_tasks)->_slots[0])) { \
        (_tsc_tasks)->_slots[_ti].fn = (_tsc_fn); \
        (_tsc_tasks)->_slots[_ti].state = (_tsc_state); \
        (_tsc_tasks)->_slots[_ti].active = true; \
        (_tsc_tasks)->_slots[_ti].name = (_tsc_name); \
        (_tsc_tasks)->_count++; \
    } \
} while(0)

#define tsc_tasks_run(_tsc_tasks) do { \
    bool _any = true; \
    while (_any) { \
        _any = false; \
        for (size_t _ti = 0; _ti < (_tsc_tasks)->_count; _ti++) { \
            if ((_tsc_tasks)->_slots[_ti].active) { \
                (_tsc_tasks)->_slots[_ti].fn((_tsc_tasks)->_slots[_ti].state); \
                _any = true; \
            } \
        } \
    } \
} while(0)

#define tsc_tasks_stop(_tsc_tasks, _tsc_name) do { \
    for (size_t _ti = 0; _ti < (_tsc_tasks)->_count; _ti++) { \
        if ((_tsc_tasks)->_slots[_ti].active && tsc_string_eq((_tsc_tasks)->_slots[_ti].name, (_tsc_name))) { \
            (_tsc_tasks)->_slots[_ti].active = false; \
        } \
    } \
} while(0)
