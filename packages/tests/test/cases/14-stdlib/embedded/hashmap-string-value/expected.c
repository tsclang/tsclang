#include "runtime.h"
#include "std/embedded.h"

typedef struct {
    String keys[8]; String values[8]; bool used[8];
    size_t capacity; size_t count;
} HashMap_string_string;

static inline void tsc_hashmap_set_string_string(HashMap_string_string *m, String key, String val) {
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

static inline opt_string tsc_hashmap_get_string_string(const HashMap_string_string *m, String key) {
    opt_string r = {0};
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
    HashMap_string_string m = {.capacity = 8};
    tsc_hashmap_set_string_string(&m, STR_LIT("k"), STR_LIT("v"));
    opt_string v = tsc_hashmap_get_string_string(&m, STR_LIT("k"));
    tsc_out_string(v.value);
    if (v.has_value) tsc_out_ch('\n');
    return 0;
}
