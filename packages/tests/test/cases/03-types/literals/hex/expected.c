#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t x = 0xFF;
    const int32_t y = 0x1A2B;
    tsc_out_i32(x);
    tsc_out_ch('\n');
    tsc_out_i32(y);
    tsc_out_ch('\n');
    return 0;
}
