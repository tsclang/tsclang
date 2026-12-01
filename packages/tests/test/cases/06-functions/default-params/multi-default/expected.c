#include "runtime.h"

int32_t calc_i32_i32_i32(int32_t x, int32_t y, int32_t z) {
    return (int32_t)((uint32_t)(int32_t)((uint32_t)x + (uint32_t)y) + (uint32_t)z);
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(calc_i32_i32_i32(1, 2, 3));
    tsc_out_ch('\n');
    tsc_out_i32(calc_i32_i32_i32(1, 10, 3));
    tsc_out_ch('\n');
    tsc_out_i32(calc_i32_i32_i32(1, 10, 20));
    tsc_out_ch('\n');
    return 0;
}
