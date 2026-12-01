#include "runtime.h"

int main(void) {
    TSC_INIT();
    double a = 1.5;
    double b = 2.5;
    double q = a + b;
    tsc_out_f64((double)(q));
    tsc_out_ch('\n');
    return 0;
}
