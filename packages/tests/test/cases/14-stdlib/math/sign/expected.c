#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)((-5.0 > 0.0) - (-5.0 < 0.0) + 0.0));
    tsc_out_ch('\n');
    tsc_out_f64((double)((0.0 > 0.0) - (0.0 < 0.0) + 0.0));
    tsc_out_ch('\n');
    tsc_out_f64((double)((3.0 > 0.0) - (3.0 < 0.0) + 0.0));
    tsc_out_ch('\n');
    return 0;
}
