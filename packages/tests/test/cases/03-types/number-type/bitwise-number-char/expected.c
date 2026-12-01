#include "runtime.h"

int main(void) {
    TSC_INIT();
    double x = 5.0;
    char c = 97U;
    double a = (double)(((int32_t)(x)) & ((int32_t)(c)));
    char b = (double)(((int32_t)(c)) & ((int32_t)(x)));
    tsc_out_f64((double)(a));
    tsc_out_ch('\n');
    tsc_out_ch(b);
    tsc_out_ch('\n');
    return 0;
}
