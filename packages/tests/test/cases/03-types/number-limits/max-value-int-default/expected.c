#include "runtime.h"
#include <float.h>

int main(void) {
    TSC_INIT();
    const double a = DBL_MAX;
    const double b = __DBL_DENORM_MIN__;
    const int16_t m = INT16_MAX;
    const int16_t n = INT16_MIN;
    tsc_out_f64((double)(a));
    tsc_out_ch(' ');
    tsc_out_f64((double)(b));
    tsc_out_ch('\n');
    tsc_out_i32((int32_t)m);
    tsc_out_ch(' ');
    tsc_out_i32((int32_t)n);
    tsc_out_ch('\n');
    return 0;
}
