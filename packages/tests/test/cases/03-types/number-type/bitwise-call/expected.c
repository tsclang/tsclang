#include "runtime.h"

double f(void) {
    return 5;
}

int main(void) {
    TSC_INIT();
    double x = (double)(((int32_t)(f())) & ((int32_t)(3)));
    tsc_out_f64((double)(x));
    tsc_out_ch('\n');
    return 0;
}
