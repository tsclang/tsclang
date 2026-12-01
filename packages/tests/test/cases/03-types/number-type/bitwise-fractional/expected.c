#include "runtime.h"

int main(void) {
    TSC_INIT();
    double x = 0.5;
    double a = (double)(((int32_t)(x)) & ((int32_t)(3)));
    tsc_out_f64((double)(a));
    tsc_out_ch('\n');
    return 0;
}
