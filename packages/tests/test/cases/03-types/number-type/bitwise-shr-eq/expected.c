#include "runtime.h"

int main(void) {
    TSC_INIT();
    double x = 20.0;
    x = (double)(((int32_t)(x)) > ((int32_t)(2)));
    tsc_out_f64((double)(x));
    tsc_out_ch('\n');
    return 0;
}
