#include "runtime.h"
#include <math.h>

extern double fabs(double x);

extern double floor(double x);

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(fabs(-3.5)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(floor(2.9)));
    tsc_out_ch('\n');
    return 0;
}
