#include "runtime.h"

int32_t mathlib_square_i32(int32_t x) {
    return (int32_t)((uint32_t)x * (uint32_t)x);
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(mathlib_square_i32(5));
    tsc_out_ch('\n');
    return 0;
}
