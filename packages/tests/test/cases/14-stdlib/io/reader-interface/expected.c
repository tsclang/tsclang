#include "runtime.h"
#include "std/io.h"


#ifndef TSC_READER_DEFINED
#define TSC_READER_DEFINED
typedef struct {
    size_t (*read)(void *self, uint8_t *buf, size_t len);
} Reader_vtable;
typedef struct { void *self; const Reader_vtable *vtable; } Reader;
#endif

void consume_Reader(Reader r) {
    size_t _n_0 = (size_t)(64);
    uint8_t *_d_1 = (uint8_t*)_tsc_arr_data_alloc(_n_0 * sizeof(uint8_t));
    memset(_d_1, 0, _n_0 * sizeof(uint8_t));
    Array_u8 buf = {.data = _d_1, .length = _n_0, .capacity = _n_0};
    const size_t n = r.vtable->read(r.self, buf.data, buf.length);
    (void)n;
    tsc_array_free_u8(&buf);
}

int main(void) {
    TSC_INIT();
    return 0;
}
