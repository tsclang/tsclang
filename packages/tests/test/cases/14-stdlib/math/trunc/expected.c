#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(trunc(3.9)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(trunc(-3.9)));
    tsc_out_ch('\n');
    return 0;
}
