#include "runtime.h"

int main(void) {
    TSC_INIT();
    double x = 20.0;
    double y = 1.0;
    double a = (double)(((int32_t)(x)) >> ((int32_t)(1)));
    double b = (double)(((int32_t)(x)) >> ((int32_t)(y)));
    tsc_out_f64((double)(a));
    tsc_out_ch('\n');
    tsc_out_f64((double)(b));
    tsc_out_ch('\n');
    return 0;
}
