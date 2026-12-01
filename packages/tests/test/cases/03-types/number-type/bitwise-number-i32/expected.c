#include "runtime.h"

int main(void) {
    TSC_INIT();
    double x = 5.0;
    int32_t y = 3;
    double a = (double)(((int32_t)(x)) & ((int32_t)(y)));
    int32_t b = (double)(((int32_t)(y)) & ((int32_t)(x)));
    tsc_out_f64((double)(a));
    tsc_out_ch('\n');
    tsc_out_i32(b);
    tsc_out_ch('\n');
    return 0;
}
