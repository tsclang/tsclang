#include "runtime.h"
#include <float.h>

int main(void) {
    TSC_INIT();
    const float a = FLT_MAX;
    const float b = FLT_MIN;
    const double c = DBL_MAX;
    const double d = DBL_MIN;
    const float e = FLT_MAX;
    tsc_out_f64((double)a);
    tsc_out_ch(' ');
    tsc_out_f64((double)b);
    tsc_out_ch('\n');
    tsc_out_f64((double)(c));
    tsc_out_ch(' ');
    tsc_out_f64((double)(d));
    tsc_out_ch('\n');
    tsc_out_f64((double)e);
    tsc_out_ch('\n');
    return 0;
}
