#include "runtime.h"

static double late = 0.0;

double initLate(void) {
    return 41;
}

double readEarly(void) {
    return late + 1;
}

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(readEarly()));
    tsc_out_ch('\n');
    late = initLate();
    return 0;
}
