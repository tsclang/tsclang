#include "runtime.h"

int32_t double_i32(int32_t x) {
    return x * 2;
}

int main(void) {
    TSC_INIT();
    const int32_t result = double_i32(21);
    tsc_out_i32(result);
    tsc_out_ch('\n');
    return 0;
}
