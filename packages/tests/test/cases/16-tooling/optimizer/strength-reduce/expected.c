#include "runtime.h"

int32_t f_i32(int32_t x) {
    return (int32_t)((uint32_t)x + (uint32_t)x);
}

int32_t g_i32(int32_t x) {
    return x << 2;
}

int32_t h_i32(int32_t x) {
    return x << 3;
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(f_i32(3));
    tsc_out_ch('\n');
    tsc_out_i32(g_i32(5));
    tsc_out_ch('\n');
    tsc_out_i32(h_i32(7));
    tsc_out_ch('\n');
    return 0;
}
