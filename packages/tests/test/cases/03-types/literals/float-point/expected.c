#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(3.14));
    tsc_out_ch('\n');
    tsc_out_f64((double)(0.5));
    tsc_out_ch('\n');
    tsc_out_f64((double)(1.0));
    tsc_out_ch('\n');
    return 0;
}
