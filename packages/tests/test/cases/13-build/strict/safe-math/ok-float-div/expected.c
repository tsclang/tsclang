#include "runtime.h"

int main(void) {
    TSC_INIT();
    double a = 10.0;
    double b = 2.0;
    double q = a / b;
    tsc_out_f64((double)(q));
    tsc_out_ch('\n');
    return 0;
}
