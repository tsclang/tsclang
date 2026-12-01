#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 1;
    double y = 2.0;
    tsc_out_i32(x);
    tsc_out_ch('\n');
    tsc_out_f64((double)(y));
    tsc_out_ch('\n');
    return 0;
}
