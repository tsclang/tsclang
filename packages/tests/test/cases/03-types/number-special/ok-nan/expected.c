#include "runtime.h"

int main(void) {
    TSC_INIT();
    const double x = NAN;
    tsc_out_f64((double)(x));
    tsc_out_ch('\n');
    return 0;
}
