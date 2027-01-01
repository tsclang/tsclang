#include "runtime.h"
#include <float.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(__DBL_DENORM_MIN__));
    tsc_out_ch('\n');
    tsc_out_f64((double)(DBL_MAX));
    tsc_out_ch('\n');
    return 0;
}
