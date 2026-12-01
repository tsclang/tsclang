#include "runtime.h"

typedef struct { int32_t _0; int32_t _1; } tuple_i32_i32;

int32_t add_i32_i32(int32_t a, int32_t b) {
    return (int32_t)((uint32_t)a + (uint32_t)b);
}

int main(void) {
    TSC_INIT();
    const tuple_i32_i32 args = {._0 = 3, ._1 = 4};
    tsc_out_i32((int32_t)((uint32_t)args._0 + (uint32_t)args._1));
    tsc_out_ch('\n');
    return 0;
}
