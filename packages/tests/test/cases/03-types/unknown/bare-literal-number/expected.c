#include "runtime.h"

int main(void) {
    TSC_INIT();
    double a = 100.0;
    double b = 100500.0;
    int32_t c = 100500;
    tsc_out_f64((double)(a));
    tsc_out_ch('\n');
    tsc_out_f64((double)(b));
    tsc_out_ch('\n');
    tsc_out_i32(c);
    tsc_out_ch('\n');
    return 0;
}
