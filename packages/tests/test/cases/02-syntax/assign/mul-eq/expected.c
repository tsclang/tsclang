#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 10;
    x = (int32_t)((uint32_t)x * (uint32_t)2);
    tsc_out_i32(x);
    tsc_out_ch('\n');
    return 0;
}
