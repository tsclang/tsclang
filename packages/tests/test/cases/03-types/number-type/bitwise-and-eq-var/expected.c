#include "runtime.h"

int main(void) {
    TSC_INIT();
    double x = 7.0;
    double y = 3.0;
    x = (double)(((int32_t)(x)) & ((int32_t)(y)));
    tsc_out_f64((double)(x));
    tsc_out_ch('\n');
    double z = 15.0;
    int32_t w = 6;
    z = (double)(((int32_t)(z)) & ((int32_t)(w)));
    tsc_out_f64((double)(z));
    tsc_out_ch('\n');
    return 0;
}
