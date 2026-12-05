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

static inline void tsc_hashmap_delete_string_i32(HashMap_string_i32 *m, String key) {
    if (m->capacity == 0) return;
    uint32_t h = tsc_djb2(key) % (uint32_t)m->capacity;
    size_t tries = 0;
    while (tries < m->capacity && m->used[h] && !tsc_string_eq(m->keys[h], key)) {
        h = (h + 1) % (uint32_t)m->capacity;
        tries++;
    }
    if (tries == m->capacity || !m->used[h] || !tsc_string_eq(m->keys[h], key)) return;
    size_t hole = h;
    for (size_t j = (h + 1) % m->capacity; j != h; j = (j + 1) % m->capacity) {
        if (!m->used[j]) break;
        size_t home = (size_t)(tsc_djb2(m->keys[j]) % (uint32_t)m->capacity);
        size_t d_hole = (hole + m->capacity - home) % m->capacity;
        size_t d_j = (j + m->capacity - home) % m->capacity;
        if (d_hole < d_j) {
            m->keys[hole] = m->keys[j];
            m->values[hole] = m->values[j];
            m->used[hole] = true;
            m->used[j] = false;
            hole = j;
        }
    }
    m->used[hole] = false;
    m->count--;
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
    tsc_hashmap_set_string_i32(&m, STR_LIT("x"), 10);
    tsc_hashmap_delete_string_i32(&m, STR_LIT("x"));
    tsc_out_bool(tsc_hashmap_has_string_i32(&m, STR_LIT("x")));
    tsc_out_ch('\n');
    return 0;
}
