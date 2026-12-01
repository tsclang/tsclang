#include "runtime.h"

static double late = 41.0;

double readEarly(void) {
    return late + 1;
}

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(readEarly()));
    tsc_out_ch('\n');
    return 0;
}
