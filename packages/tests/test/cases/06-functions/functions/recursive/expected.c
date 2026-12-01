#include "runtime.h"

int32_t factorial_i32(int32_t n) {
    if (n <= 1) {
        return 1;
    }
    return (int32_t)((uint32_t)n * (uint32_t)factorial_i32(n - 1));
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(factorial_i32(5));
    tsc_out_ch('\n');
    return 0;
}
