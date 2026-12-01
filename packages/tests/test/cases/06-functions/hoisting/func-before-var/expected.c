#include "runtime.h"

static double limit = 41.0;

double readConfig(void) {
    return limit + 1;
}

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(readConfig()));
    tsc_out_ch('\n');
    return 0;
}
