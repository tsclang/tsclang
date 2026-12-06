#include "runtime.h"

int main(void) {
    TSC_INIT();
    uint8_t a = 5U;
    uint16_t b = (uint16_t)a;
    int16_t c = -3;
    int32_t d = (int32_t)c;
    tsc_out_u32((unsigned)b);
    tsc_out_ch(' ');
    tsc_out_i32(d);
    tsc_out_ch('\n');
    return 0;
}
