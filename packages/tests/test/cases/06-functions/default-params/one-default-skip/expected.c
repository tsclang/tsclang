#include "runtime.h"

int32_t add_i32_i32(int32_t x, int32_t y) {
    return (int32_t)((uint32_t)x + (uint32_t)y);
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(add_i32_i32(5, 10));
    tsc_out_ch('\n');
    return 0;
}
