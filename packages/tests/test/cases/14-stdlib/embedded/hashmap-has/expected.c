#include "runtime.h"
#include "std/embedded.h"

typedef struct {
    String keys[8]; int32_t values[8]; bool used[8];
    size_t capacity; size_t count;
} HashMap_string_i32;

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

static inline bool tsc_hashmap_has_string_i32(const HashMap_string_i32 *m, String key) {
    if (m->capacity == 0) return false;
    uint32_t h = tsc_djb2(key) % (uint32_t)m->capacity;
    size_t tries = 0;
    while (tries < m->capacity && m->used[h] && !tsc_string_eq(m->keys[h], key)) {
        h = (h + 1) % (uint32_t)m->capacity;
        tries++;
    }
    return tries < m->capacity && m->used[h] && tsc_string_eq(m->keys[h], key);
}

int main(void) {
    TSC_INIT();
    HashMap_string_i32 m = {.capacity = 8};
    tsc_hashmap_set_string_i32(&m, STR_LIT("k"), 1);
    tsc_out_bool(tsc_hashmap_has_string_i32(&m, STR_LIT("k")));
    tsc_out_ch('\n');
    tsc_out_bool(tsc_hashmap_has_string_i32(&m, STR_LIT("z")));
    tsc_out_ch('\n');
    return 0;
}
