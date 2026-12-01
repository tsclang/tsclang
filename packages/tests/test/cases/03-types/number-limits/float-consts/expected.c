#include "runtime.h"
#include <float.h>

int main(void) {
    TSC_INIT();
    const double nan = NAN;
    const double posInf = INFINITY;
    const double negInf = (-INFINITY);
    const double eps = DBL_EPSILON;
    tsc_out_f64((double)(nan));
    tsc_out_ch('\n');
    tsc_out_f64((double)(posInf));
    tsc_out_ch('\n');
    tsc_out_f64((double)(negInf));
    tsc_out_ch('\n');
    return 0;
}
