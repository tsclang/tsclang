#include "runtime.h"

typedef struct {
    String keys[8];
    String values[8];
    bool used[8];
    size_t capacity;
    size_t count;
} StaticMap_string_string;

static StaticMap_string_string m = {.capacity = 8};

static inline void tsc_staticmap_set_string_string(StaticMap_string_string *m, String key, String val) {
    for (size_t i = 0; i < m->capacity; i++) {
        if (m->used[i] && tsc_string_eq(m->keys[i], key)) { m->values[i] = val; return; }
    }
    for (size_t i = 0; i < m->capacity; i++) {
        if (!m->used[i]) { m->keys[i] = key; m->values[i] = val; m->used[i] = true; m->count++; return; }
    }
}

static inline opt_string tsc_staticmap_get_string_string(const StaticMap_string_string *m, String key) {
    opt_string r = {0};
    for (size_t i = 0; i < m->capacity; i++) {
        if (m->used[i] && tsc_string_eq(m->keys[i], key)) { r.has_value = true; r.value = m->values[i]; break; }
    }
    return r;
}

int main(void) {
    TSC_INIT();
    tsc_staticmap_set_string_string(&m, STR_LIT("k"), STR_LIT("v"));
    opt_string v = tsc_staticmap_get_string_string(&m, STR_LIT("k"));
    tsc_out_string(v.value);
    if (v.has_value) tsc_out_ch('\n');
    return 0;
}
