#include "runtime.h"
#include "std/io.h"


#ifndef TSC_READER_DEFINED
#define TSC_READER_DEFINED
typedef struct {
    size_t (*read)(void *self, uint8_t *buf, size_t len);
} Reader_vtable;
typedef struct { void *self; const Reader_vtable *vtable; } Reader;
#endif

int32_t countBytes_Reader(Reader r) {
    uint8_t _buf_data_0[64] = {0};
    Array_u8 buf = {.data = _buf_data_0, .length = 64, .capacity = 64};
    return r.vtable->read(r.self, buf.data, buf.length);
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(countBytes_Reader(tsc_stdin()));
    tsc_out_ch('\n');
    return 0;
}
