#include "runtime.h"

int main(void) {
    TSC_INIT();
    double x = 5.0;
    double a = (double)(((int32_t)(x)) & ((int32_t)(3)));
    double b = (double)(((int32_t)(x)) | ((int32_t)(8)));
    double c = (double)(((int32_t)(x)) ^ ((int32_t)(1)));
    double d = (double)(((int32_t)(x)) << ((int32_t)(1)));
    double e = (double)(((int32_t)(x)) >> ((int32_t)(1)));
    tsc_out_f64((double)(a));
    tsc_out_ch('\n');
    tsc_out_f64((double)(b));
    tsc_out_ch('\n');
    tsc_out_f64((double)(c));
    tsc_out_ch('\n');
    tsc_out_f64((double)(d));
    tsc_out_ch('\n');
    tsc_out_f64((double)(e));
    tsc_out_ch('\n');
    return 0;
}
