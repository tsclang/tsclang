#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_i32((int32_t)__builtin_clz((uint32_t)(1)));
    tsc_out_ch('\n');
    tsc_out_i32((int32_t)__builtin_clz((uint32_t)(0x80000000)));
    tsc_out_ch('\n');
    return 0;
}
