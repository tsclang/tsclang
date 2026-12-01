#include "runtime.h"

typedef struct { int32_t v; } Foo;

int main(void) {
    TSC_INIT();
    tsc_out_i32(((Foo){ .v = 3 }).v);
    tsc_out_ch('\n');
    return 0;
}
