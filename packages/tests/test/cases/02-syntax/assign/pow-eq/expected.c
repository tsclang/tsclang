#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    double x = 2.0;
    x = pow(x, 8.0);
    tsc_out_f64((double)(x));
    tsc_out_ch('\n');
    return 0;
}
