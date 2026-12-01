#include "runtime.h"

int32_t module_add_i32_i32(int32_t a, int32_t b) {
    return (int32_t)((uint32_t)a + (uint32_t)b);
}

int32_t module_mul_i32_i32(int32_t a, int32_t b) {
    return (int32_t)((uint32_t)a * (uint32_t)b);
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(module_add_i32_i32(3, 4));
    tsc_out_ch('\n');
    tsc_out_i32(module_mul_i32_i32(3, 4));
    tsc_out_ch('\n');
    return 0;
}
