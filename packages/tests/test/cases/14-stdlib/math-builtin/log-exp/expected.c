#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(log(1)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(log2(8)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(log10(100)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(exp(0)));
    tsc_out_ch('\n');
    return 0;
}
