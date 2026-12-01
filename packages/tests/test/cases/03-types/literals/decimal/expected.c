#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_f64(42.0);
    tsc_out_ch('\n');
    tsc_out_f64(0.0);
    tsc_out_ch('\n');
    tsc_out_f64(-1.0);
    tsc_out_ch('\n');
    return 0;
}
