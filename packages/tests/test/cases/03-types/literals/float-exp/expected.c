#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(1e3));
    tsc_out_ch('\n');
    tsc_out_f64((double)(2.5e-2));
    tsc_out_ch('\n');
    return 0;
}
