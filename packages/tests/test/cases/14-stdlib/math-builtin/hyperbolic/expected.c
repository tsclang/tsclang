#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(sinh(0.0)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(cosh(0.0)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(tanh(0.0)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(asinh(0.0)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(acosh(1.0)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(atanh(0.0)));
    tsc_out_ch('\n');
    return 0;
}
