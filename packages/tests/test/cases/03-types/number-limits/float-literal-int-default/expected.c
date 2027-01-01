#include "runtime.h"

int main(void) {
    TSC_INIT();
    const double a = 1.5;
    const double b = 1.0;
    tsc_out_f64((double)(a));
    tsc_out_ch('\n');
    tsc_out_f64((double)(b));
    tsc_out_ch('\n');
    tsc_out_f64((double)(a + 0.5));
    tsc_out_ch('\n');
    return 0;
}
