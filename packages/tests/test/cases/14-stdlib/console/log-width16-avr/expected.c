#include "runtime.h"

int main(void) {
    TSC_INIT();
    int16_t n = 42;
    uint8_t a = 250U;
    uint16_t b = 65535U;
    int8_t c = -5;
    int32_t d = 100;
    tsc_out_i16(n);
    tsc_out_ch('\n');
    tsc_out_u16(a);
    tsc_out_ch(' ');
    tsc_out_u16(b);
    tsc_out_ch('\n');
    tsc_out_i16(c);
    tsc_out_ch('\n');
    tsc_out_i32((int32_t)(d));
    tsc_out_ch('\n');
    return 0;
}
