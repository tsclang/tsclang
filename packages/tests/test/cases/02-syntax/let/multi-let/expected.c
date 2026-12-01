#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t a = 10;
    int32_t b = 20;
    int32_t c = 30;
    tsc_out_i32(a);
    tsc_out_ch('\n');
    tsc_out_i32(b);
    tsc_out_ch('\n');
    tsc_out_i32(c);
    tsc_out_ch('\n');
    return 0;
}
