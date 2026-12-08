#include "runtime.h"

typedef struct { int32_t a; int32_t b; } Pair_i32;

void _tsc_main(void) {
    Pair_i32 p = {0};
    p.a = 3;
    p.b = 4;
    tsc_out_i32((int32_t)((uint32_t)p.a + (uint32_t)p.b));
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
