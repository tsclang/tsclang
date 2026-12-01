#include "runtime.h"

int main(void) {
    TSC_INIT();
    double x = 7.0;
    double y = 3.0;
    double a = (double)(((int32_t)(x + 1)) & ((int32_t)(y + 1)));
    double b = (double)(((int32_t)(x * 2)) | ((int32_t)(y)));
    double c = (double)(((int32_t)(x + 1)) & ((int32_t)(y - 1)));
    double d = (double)(((int32_t)(x - 3)) ^ ((int32_t)(y + 2)));
    tsc_out_f64((double)(a));
    tsc_out_ch('\n');
    tsc_out_f64((double)(b));
    tsc_out_ch('\n');
    tsc_out_f64((double)(c));
    tsc_out_ch('\n');
    tsc_out_f64((double)(d));
    tsc_out_ch('\n');
    return 0;
}
