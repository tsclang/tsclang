#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(fabs(-5)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(fabs(3.14)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(fmin(1, 2)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(fmax(1, 2)));
    tsc_out_ch('\n');
    return 0;
}
