#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t a = 5;
    const int32_t b = 40;
    const int32_t c = 63;
    tsc_out_i32(a);
    tsc_out_ch(' ');
    tsc_out_i32(b);
    tsc_out_ch(' ');
    tsc_out_i32(c);
    tsc_out_ch('\n');
    return 0;
}
