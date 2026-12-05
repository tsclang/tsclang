#include "runtime.h"
#include "std/embedded.h"

typedef struct {
    String keys[64]; int32_t values[64]; bool used[64];
    size_t capacity; size_t count;
} HashMap_string_i32;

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
    HashMap_string_i32 m = {.capacity = 64};
    tsc_out_bool(tsc_hashmap_has_string_i32(&m, STR_LIT("x")));
    tsc_out_ch('\n');
    return 0;
}
