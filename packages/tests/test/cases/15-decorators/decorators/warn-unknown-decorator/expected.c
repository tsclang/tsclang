#include "runtime.h"

typedef struct { int32_t v; } Emitter;

int main(void) {
    TSC_INIT();
    Emitter e = { .v = 1 };
    tsc_out_i32(e.v);
    tsc_out_ch('\n');
    return 0;
}
