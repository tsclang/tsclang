#include "runtime.h"

int main(void) {
    TSC_INIT();
    double a = 1.0;
    double b = 2.0;
    double c = 3.0;
    tsc_out_f64((double)(a + b + c));
    tsc_out_ch('\n');
    return 0;
}
