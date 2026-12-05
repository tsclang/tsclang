#include "runtime.h"

typedef struct {
    uint8_t keys[8];
    int32_t values[8];
    bool used[8];
    size_t capacity;
    size_t count;
} StaticMap_u8_i32;
typedef struct { bool has_value; int32_t value; } opt_i32;

static StaticMap_u8_i32 m = {.capacity = 8};

static inline void tsc_staticmap_set_u8_i32(StaticMap_u8_i32 *m, uint8_t key, int32_t val) {
    for (size_t i = 0; i < m->capacity; i++) {
        if (m->used[i] && m->keys[i] == key) { m->values[i] = val; return; }
    }
    for (size_t i = 0; i < m->capacity; i++) {
        if (!m->used[i]) { m->keys[i] = key; m->values[i] = val; m->used[i] = true; m->count++; return; }
    }
}

static inline opt_i32 tsc_staticmap_get_u8_i32(const StaticMap_u8_i32 *m, uint8_t key) {
    opt_i32 r = {0};
    for (size_t i = 0; i < m->capacity; i++) {
        if (m->used[i] && m->keys[i] == key) { r.has_value = true; r.value = m->values[i]; break; }
    }
    return r;
}

static inline bool tsc_staticmap_has_u8_i32(const StaticMap_u8_i32 *m, uint8_t key) {
    for (size_t i = 0; i < m->capacity; i++) {
        if (m->used[i] && m->keys[i] == key) return true;
    }
    return false;
}

static inline void tsc_staticmap_delete_u8_i32(StaticMap_u8_i32 *m, uint8_t key) {
    for (size_t i = 0; i < m->capacity; i++) {
        if (m->used[i] && m->keys[i] == key) { m->used[i] = false; m->count--; return; }
    }
}

static inline void tsc_staticmap_clear_u8_i32(StaticMap_u8_i32 *m) {
    for (size_t i = 0; i < m->capacity; i++) m->used[i] = false;
    m->count = 0;
}

int main(void) {
    TSC_INIT();
    tsc_staticmap_set_u8_i32(&m, 1, 10);
    tsc_staticmap_set_u8_i32(&m, 2, 20);
    tsc_staticmap_set_u8_i32(&m, 2, 21);
    opt_i32 v = tsc_staticmap_get_u8_i32(&m, 2);
    tsc_out_i32(v.value);
    if (v.has_value) tsc_out_ch('\n');
    tsc_out_bool(tsc_staticmap_has_u8_i32(&m, 1));
    tsc_out_ch('\n');
    tsc_staticmap_delete_u8_i32(&m, 1);
    tsc_out_bool(tsc_staticmap_has_u8_i32(&m, 1));
    tsc_out_ch('\n');
    tsc_staticmap_clear_u8_i32(&m);
    tsc_out_bool(tsc_staticmap_has_u8_i32(&m, 2));
    tsc_out_ch('\n');
    return 0;
}
