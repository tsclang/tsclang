#include "runtime.h"

int main(void) {
    TSC_INIT();
    double x = 5.0;
    bool b = true;
    double a = (double)(((int32_t)(x)) & ((int32_t)(b)));
    bool c = (double)(((int32_t)(b)) & ((int32_t)(x)));
    double d = (double)(((int32_t)(x)) & ((int32_t)(true)));
    tsc_out_f64((double)(a));
    tsc_out_ch('\n');
    tsc_out_bool(c);
    tsc_out_ch('\n');
    tsc_out_f64((double)(d));
    tsc_out_ch('\n');
    return 0;
}
