#include "runtime.h"

double getValue(void) {
    return 100;
}

int main(void) {
    TSC_INIT();
    const double x = getValue();
    tsc_out_f64((double)(x));
    tsc_out_ch('\n');
    return 0;
}
