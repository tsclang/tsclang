#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(sin(0)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(cos(0)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(tan(0)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(asin(0)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(acos(1)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(atan(0)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(atan2(1, 1)));
    tsc_out_ch('\n');
    return 0;
}
