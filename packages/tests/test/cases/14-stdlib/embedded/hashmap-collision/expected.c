#include "runtime.h"
#include "std/embedded.h"

typedef struct {
    String keys[4]; int32_t values[4]; bool used[4];
    size_t capacity; size_t count;
} HashMap_string_i32;
typedef struct { bool has_value; int32_t value; } opt_i32;

static inline void tsc_hashmap_set_string_i32(HashMap_string_i32 *m, String key, int32_t val) {
    if (m->capacity == 0) return;
    uint32_t h = tsc_djb2(key) % (uint32_t)m->capacity;
    size_t tries = 0;
    while (tries < m->capacity && m->used[h] && !tsc_string_eq(m->keys[h], key)) {
        h = (h + 1) % (uint32_t)m->capacity;
        tries++;
    }
    if (tries == m->capacity) return;
    if (!m->used[h]) { m->used[h] = true; m->keys[h] = key; m->count++; }
    m->values[h] = val;
}

static inline opt_i32 tsc_hashmap_get_string_i32(const HashMap_string_i32 *m, String key) {
    opt_i32 r = {0};
    if (m->capacity == 0) return r;
    uint32_t h = tsc_djb2(key) % (uint32_t)m->capacity;
    size_t tries = 0;
    while (tries < m->capacity && m->used[h] && !tsc_string_eq(m->keys[h], key)) {
        h = (h + 1) % (uint32_t)m->capacity;
        tries++;
    }
    if (tries < m->capacity && m->used[h] && tsc_string_eq(m->keys[h], key)) {
        r.has_value = true;
        r.value = m->values[h];
    }
    return r;
}

int main(void) {
    TSC_INIT();
    HashMap_string_i32 m = {.capacity = 4};
    tsc_hashmap_set_string_i32(&m, STR_LIT("a"), 1);
    tsc_hashmap_set_string_i32(&m, STR_LIT("b"), 2);
    tsc_hashmap_set_string_i32(&m, STR_LIT("c"), 3);
    tsc_out_bool(tsc_hashmap_get_string_i32(&m, STR_LIT("b")).has_value);
    tsc_out_ch('\n');
    return 0;
}
