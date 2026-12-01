#include "runtime.h"

int main(void) {
    TSC_INIT();
    double x = 5.0;
    double a = (double)(~((int32_t)(x)));
    tsc_out_f64((double)(a));
    tsc_out_ch('\n');
    return 0;
}
