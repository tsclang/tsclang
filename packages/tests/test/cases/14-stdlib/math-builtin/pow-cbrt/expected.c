#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(pow(2, 10)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(cbrt(27)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(hypot(3, 4)));
    tsc_out_ch('\n');
    return 0;
}
