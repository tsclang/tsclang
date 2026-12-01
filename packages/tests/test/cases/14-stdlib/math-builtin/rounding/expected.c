#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(floor(2.7)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(ceil(2.1)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(round(2.5)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(round(2.4)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(trunc(2.9)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(trunc(-2.9)));
    tsc_out_ch('\n');
    return 0;
}
