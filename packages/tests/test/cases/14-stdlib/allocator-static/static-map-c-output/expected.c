#include "runtime.h"

typedef struct {
    uint8_t keys[16];
    int32_t values[16];
    bool used[16];
    size_t capacity;
    size_t count;
} StaticMap_u8_i32;

static StaticMap_u8_i32 m = {.capacity = 16};

static inline void tsc_staticmap_set_u8_i32(StaticMap_u8_i32 *m, uint8_t key, int32_t val) {
    for (size_t i = 0; i < m->capacity; i++) {
        if (m->used[i] && m->keys[i] == key) { m->values[i] = val; return; }
    }
    for (size_t i = 0; i < m->capacity; i++) {
        if (!m->used[i]) { m->keys[i] = key; m->values[i] = val; m->used[i] = true; m->count++; return; }
    }
}

int main(void) {
    TSC_INIT();
    tsc_staticmap_set_u8_i32(&m, 1, 100);
    return 0;
}
