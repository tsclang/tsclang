#include "runtime.h"
#include "std/io.h"


#ifndef TSC_WRITER_DEFINED
#define TSC_WRITER_DEFINED
typedef struct {
    size_t (*write)(void *self, const uint8_t *buf, size_t len);
} Writer_vtable;
typedef struct { void *self; const Writer_vtable *vtable; } Writer;
#endif

void emit_Writer_Array_u8(Writer w, Array_u8 data) {
    w.vtable->write(w.self, data.data, data.length);
    tsc_array_free_u8(&data);
}

int main(void) {
    TSC_INIT();
    return 0;
}
