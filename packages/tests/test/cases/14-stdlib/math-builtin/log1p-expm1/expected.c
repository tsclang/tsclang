#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(log1p(0.0)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(expm1(0.0)));
    tsc_out_ch('\n');
    return 0;
}
