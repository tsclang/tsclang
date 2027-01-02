#include "runtime.h"

static double x;

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(x));
    tsc_out_ch('\n');
    x = 5;
    return 0;
}
