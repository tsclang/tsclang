#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int8_t a = 127;
    const int8_t b = -128;
    const uint8_t c = 255U;
    const int16_t d = 32767;
    const uint16_t e = 65535U;
    const int32_t f = 2147483647;
    const uint32_t g = 4294967295U;
    const int64_t h = 9223372036854775807LL;
    tsc_out_i32((int32_t)a);
    tsc_out_ch(' ');
    tsc_out_i32((int32_t)b);
    tsc_out_ch(' ');
    tsc_out_u32((unsigned)c);
    tsc_out_ch(' ');
    tsc_out_i32((int32_t)d);
    tsc_out_ch(' ');
    tsc_out_u32((unsigned)e);
    tsc_out_ch(' ');
    tsc_out_i32(f);
    tsc_out_ch(' ');
    tsc_out_u32(g);
    tsc_out_ch(' ');
    tsc_out_i64(h);
    tsc_out_ch('\n');
    return 0;
}
